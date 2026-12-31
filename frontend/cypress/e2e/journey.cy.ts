// Runs against `make e2e-server`; the stub's reply is chosen by a [[fake:NAME]] marker in the message.
function send(text: string) {
  cy.get('textarea[aria-label="Message"]').type(text);
  cy.get('button[aria-label="Send"]').click();
}

function toggleIllustrate() {
  cy.get('button[aria-label="Add to message"]').click();
  cy.get('button[aria-label="Illustrate the reply"]').click();
}

describe("smoke journey", () => {
  beforeEach(() => {
    cy.visit("/");
  });

  it("streams the stub reply for a plain message", () => {
    send("hello");
    cy.contains("Hello from the fake upstream.").should("be.visible");
  });

  it("asks for the price, sends saved visuals to the image provider, and jumps from the total gallery", () => {
    cy.request("POST", "/api/chats").then(({ body: chat }) => {
      cy.request("PATCH", `/api/chats/${chat.id}`, { title: "Lighthouse story" });
      cy.request("PUT", `/api/chats/${chat.id}/visuals`, {
        style: "Ink wash in cool blues",
        cast: { Mira: "Silver braid, green coat" },
      });
    });
    cy.visit("/");
    cy.contains("button", "Lighthouse story").click();
    toggleIllustrate();
    send("draw [[fake:visuals]]");
    cy.contains("button", "Generate · about $0.03").should("be.visible");
    cy.request("http://127.0.0.1:18765/last-image").its("body").should("deep.equal", {});
    cy.screenshot("price-card", { capture: "viewport" });
    cy.contains("button", "Generate · about $0.03").click();
    cy.contains("figcaption", "by the lighthouse").should("exist");
    cy.request("http://127.0.0.1:18765/last-image").its("body.prompt").should("equal",
      "Mira by the lighthouse\nMira: Silver braid, green coat\nStyle: Ink wash in cool blues");

    // Open the cross-chat Gallery from a blank chat and jump straight back to the source chat.
    cy.contains("button", "New chat").click();
    cy.contains("button", "Gallery").click();
    cy.get('[role="dialog"]').contains("Lighthouse story").should("exist");
    cy.get('[role="dialog"] button[aria-label="Reveal hidden image"]').click();
    cy.get('[role="dialog"] button[aria-label^="Open Illustration"][aria-label*="Lighthouse story"]').click();
    cy.get('[role="dialog"][aria-label*="Media viewer"] button[aria-label="Open chat Lighthouse story"]').click();
    cy.contains("h1", "Lighthouse story").should("be.visible");
    cy.contains("figcaption", "by the lighthouse").should("exist");
  });

  it("works a picture out with questions, from the first answer to the picture, in one card", () => {
    toggleIllustrate();
    send("a lighthouse keeper, work it out first [[fake:brainstorm]]");
    cy.contains("h3", "What moment are we in?").should("be.visible");
    cy.wait(600);
    cy.screenshot("brainstorm-question", { capture: "viewport" });
    cy.intercept("POST", "/api/chats/*/brainstorm", (req) => { req.on("response", (res) => { res.setDelay(1500); }); }).as("answer");
    cy.get('section[aria-label="Picture brainstorm"]').then(($card) => {
      const before = $card[0]!.offsetHeight;
      cy.contains("button", "A storm is arriving").click();
      cy.contains('p:not([role="status"])', "Writing the next question").should("be.visible");
      cy.contains("button", "Change").should("be.visible");
      cy.contains("h3", "What moment are we in?").should("not.exist");
      cy.get('section[aria-label="Picture brainstorm"]').invoke("outerHeight").should("be.gte", before - 1);
      cy.screenshot("brainstorm-loading", { capture: "viewport" });
      cy.contains("h3", "What else belongs in it?").should("be.visible");
      cy.get('section[aria-label="Picture brainstorm"]').invoke("outerHeight").should("be.gte", before - 1);
    });
    cy.contains("h3", "What else belongs in it?").should("be.visible");
    cy.contains("button", "A ship far out").click();
    cy.screenshot("brainstorm-several", { capture: "viewport" });
    cy.contains("button", "Next").click();
    cy.contains("button", "Make the picture · about $0.03").should(($button) => {
      const list = $button.closest("[data-image-bounds]")[0]!.getBoundingClientRect();
      expect($button[0]!.getBoundingClientRect().bottom).to.be.at.most(list.bottom);
    });
    cy.contains("h3", "Here is your picture in words").should("be.visible");
    cy.screenshot("brainstorm-card", { capture: "viewport" });
    cy.viewport(1000, 420);
    cy.get("[data-image-bounds]").should(($list) => {
      expect($list[0]!.scrollHeight).to.be.greaterThan($list[0]!.clientHeight);
      const page = $list[0]!.ownerDocument.documentElement;
      expect(page.scrollHeight).to.equal(page.clientHeight);
    });
    cy.viewport(400, 800);
    cy.contains("button", "Make the picture · about $0.03").click();
    cy.contains("h3", "Your picture is ready").should("exist");
    cy.contains("a", "Download").should("have.attr", "download");
    cy.get('button[aria-label="Change your answers"]').should("exist");
    cy.screenshot("brainstorm-done", { capture: "viewport" });
  });

  it("pictures a reply that came without a picture, with an edited description", () => {
    send("hello");
    cy.contains("button", "Picture this scene").click();
    cy.get('textarea[aria-label="Picture description"]').should("contain.value", "lighthouse at dusk").type(" Seagulls overhead");
    cy.wait(600);
    cy.contains("button", "Generate · about $0.03").scrollIntoView();
    cy.screenshot("scene-card", { capture: "viewport" });
    cy.contains("button", "Generate · about $0.03").click();
    cy.contains("button", "Edit and redo").should("exist");
    cy.request("http://127.0.0.1:18765/last-image").its("body.prompt").should("contain", "Seagulls overhead");
  });

  it("filters and sorts chat prices without overwriting the selected model", () => {
    const others = Array.from({ length: 30 }, (_, i) => `midrange-${i}`);
    cy.intercept("POST", "/api/profiles/models", {
      models: ["fake-model", "a-free", "b-fast", "unknown", ...others], context_windows: null,
      prices: {
        "fake-model": { input: 2, output: 10 }, "a-free": { input: 0, output: 0 }, "b-fast": { input: 0.1, output: 0.5 },
        ...Object.fromEntries(others.map(id => [id, { input: 1, output: 5 }])),
      },
    });
    cy.contains("button", "Providers").click();
    cy.contains("button", "Edit").click();
    cy.contains("button", "Free 1").click();
    cy.get('[role="option"]').should("have.length", 1).and("contain.text", "a-free");
    cy.get('input[aria-label="Model"]').should("have.value", "fake-model");
    cy.contains("button", "Output ↑").click();
    cy.get('[role="option"]').eq(1).should("contain.text", "b-fast").and("contain.text", "$0.1 / $0.5").and("be.visible");
    cy.contains('[role="option"]', "b-fast").click();
    cy.get('input[aria-label="Model"]').should("have.value", "b-fast");
    cy.contains("button", "Cancel").click();
    cy.contains("button", "Close").click();
    cy.get('[role="dialog"]', { timeout: 15000 }).should("not.exist");
    cy.get('button[title="Choose the model for this chat"]').click();
    cy.contains("button", "Input ↑").click();
    cy.get('[role="option"]').first().should("contain.text", "a-free").and("be.visible");
    cy.contains("button", "Free 1").click();
    cy.get('[role="option"]').should("not.contain.text", "fake-model");
    cy.contains('[role="option"]', "a-free").click();
    cy.get('button[title="Choose the model for this chat"]').should("contain.text", "a-free");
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
