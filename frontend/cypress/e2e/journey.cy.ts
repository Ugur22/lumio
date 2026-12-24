// Runs against `make e2e-server`; the stub's reply is chosen by a [[fake:NAME]] marker in the message.
function send(text: string) {
  cy.get('textarea[aria-label="Message"]').type(text);
  cy.get('button[aria-label="Send"]').click();
}

describe("smoke journey", () => {
  beforeEach(() => {
    cy.visit("/");
  });

  it("streams the stub reply for a plain message", () => {
    send("hello");
    cy.contains("Hello from the fake upstream.").should("be.visible");
  });

  it("sends a named character’s appearance and style to the image provider", () => {
    cy.contains("button", "Visuals").click();
    cy.get('textarea[aria-label="Style"]').type("Ink wash in cool blues");
    cy.contains("button", "Add character").click();
    cy.get('input[aria-label="Character name"]').type("Mira");
    cy.get('input[aria-label="Appearance"]').type("Silver braid, green coat");
    cy.contains("button", "Save visuals").click();
    cy.get('[role="dialog"]').should("not.exist");
    cy.get('button[aria-label="Illustrate the reply"]').click();
    send("draw [[fake:visuals]]");
    cy.contains("figcaption", "by the lighthouse").should("exist");
    cy.request("http://127.0.0.1:18765/last-image").its("body.prompt").should("equal",
      "Mira by the lighthouse\nMira: Silver braid, green coat\nStyle: Ink wash in cool blues");
  });

  it("shows the error state when the upstream fails", () => {
    send("boom [[fake:error]]");
    cy.get('[role="alert"]').should("contain.text", "fake upstream failure");
    cy.get('textarea[aria-label="Message"]').should("be.visible");
  });

  it("runs a JavaScript code block and shows its output", () => {
    send("show code [[fake:code]]");
    cy.get('button[aria-label="Run JavaScript code"]').click();
    cy.get('[role="region"][aria-label="Output"]', { timeout: 20000 }).should("contain.text", "fake-code-output");
  });
});
