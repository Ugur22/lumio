# A daily snapshot of the server's disk, kept for 7 days, and an email when none was made. Nothing here changes the server.

data "aws_iam_policy_document" "dlm_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["dlm.amazonaws.com"]
    }
  }
}

# Used by the AWS snapshot service, not attached to the instance.
resource "aws_iam_role" "snapshots" {
  name               = "lumio-snapshots"
  assume_role_policy = data.aws_iam_policy_document.dlm_assume.json
}

resource "aws_iam_role_policy_attachment" "snapshots" {
  role       = aws_iam_role.snapshots.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole"
}

resource "aws_dlm_lifecycle_policy" "daily" {
  description        = "Lumio daily snapshot"
  execution_role_arn = aws_iam_role.snapshots.arn
  state              = "ENABLED"

  policy_details {
    resource_types = ["INSTANCE"]
    # The tag on aws_instance.lumio in main.tf; renaming it there stops the snapshots.
    target_tags = {
      Name = "Lumio"
    }

    schedule {
      name = "daily"

      create_rule {
        interval      = 24
        interval_unit = "HOURS"
        times         = ["04:00"]
      }

      retain_rule {
        count = 7
      }

      tags_to_add = {
        Name = "lumio-daily"
      }
    }
  }

  depends_on = [aws_iam_role_policy_attachment.snapshots]
}

# Snapshots hold the chats, the encrypted keys and the master key. Applies to every snapshot in this region.
resource "aws_ebs_snapshot_block_public_access" "this" {
  state = "block-all-sharing"
}

resource "aws_sns_topic" "alerts" {
  name = "lumio-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# Counts successes, so it also fires when the policy silently matches nothing: no data is treated as a failure.
resource "aws_cloudwatch_metric_alarm" "no_snapshot" {
  alarm_name          = "lumio-no-snapshot-in-36-hours"
  alarm_description   = "No completed disk snapshot of the Lumio server in the last 36 hours."
  namespace           = "AWS/EBS"
  metric_name         = "SnapshotsCreateCompleted"
  dimensions          = { DLMPolicyId = aws_dlm_lifecycle_policy.daily.id }
  statistic           = "Sum"
  period              = 21600
  evaluation_periods  = 6
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}
