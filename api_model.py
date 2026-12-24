"""The base of every API model."""

from pydantic import BaseModel, ConfigDict


class ApiModel(BaseModel):
    # Responses always carry every field, so the generated TypeScript must not mark defaulted ones optional.
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)
