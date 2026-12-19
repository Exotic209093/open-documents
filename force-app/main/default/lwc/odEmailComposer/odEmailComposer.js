import { LightningElement, api } from "lwc";
import getEmailDefaults from "@salesforce/apex/ODGenerateController.getEmailDefaults";
import emailDocument from "@salesforce/apex/ODGenerateController.emailDocument";
import sendEmailOnly from "@salesforce/apex/ODGenerateController.sendEmailOnly";
import { isValidEmail, reduceError, splitAddresses } from "c/odUtils";

export const MAX_RECIPIENTS = 25;

/**
 * Compact composer that e-mails a generated document (docs/contracts.md, "Email delivery").
 * Loads suggested recipients, subject and body from getEmailDefaults(generationId).
 * Fires `sent` with { to, cc, subject } after emailDocument succeeds, and `cancel` when closed.
 * With `email-only` (an EMAIL-format template) the merged template is the message: the body
 * field is hidden and Send calls sendEmailOnly, which merges, sends and logs the generation.
 */
export default class OdEmailComposer extends LightningElement {
  @api fileName;
  /** The merged template is the message: no body field, no attachment (sendEmailOnly). */
  @api emailOnly = false;

  to = [];
  cc = [];
  suggestions = [];
  subject = "";
  body = "";
  /** Org-wide address the email comes from; blank means the user. */
  fromAddress = "";
  /** Why the configured org-wide address can't be used, so the email comes from the user. */
  fromProblem = "";
  toDraft = "";
  ccDraft = "";
  showCc = false;

  loading = true;
  loadError;
  sending = false;
  sendError;
  sent = false;

  _generationId;

  @api
  get generationId() {
    return this._generationId;
  }
  set generationId(value) {
    const changed = value !== this._generationId;
    this._generationId = value;
    if (changed && value) {
      this.loadDefaults();
    }
  }

  async loadDefaults() {
    this.loading = true;
    this.loadError = null;
    try {
      const d = (await getEmailDefaults({
        generationId: this._generationId
      })) || { to: [] };
      const suggested = (d.to || []).filter((r) => r && r.address);
      // The first suggestion is prefilled; the rest are one click away.
      this.to = suggested.slice(0, 1).map((r) => this.recipient(r.address, r));
      this.suggestions = suggested.slice(1).map((r) => ({
        address: r.address,
        label: r.label ? `${r.label} <${r.address}>` : r.address
      }));
      this.subject = d.subject || "";
      this.body = d.body || "";
      this.fromAddress = d.from || "";
      this.fromProblem = d.fromProblem || "";
    } catch (error) {
      // The composer still works without defaults.
      this.loadError = reduceError(error);
    } finally {
      this.loading = false;
    }
  }

  recipient(address, info) {
    const label = info && info.label ? info.label : address;
    return { address, label, name: address, valid: isValidEmail(address) };
  }

  // ---------- recipients ----------

  handleToInput(event) {
    this.toDraft = event.target.value;
  }

  handleCcInput(event) {
    this.ccDraft = event.target.value;
  }

  handleToKeydown(event) {
    if (this.isCommitKey(event)) {
      event.preventDefault();
      this.commit("to");
    }
  }

  handleCcKeydown(event) {
    if (this.isCommitKey(event)) {
      event.preventDefault();
      this.commit("cc");
    }
  }

  handleToBlur() {
    this.commit("to");
  }

  handleCcBlur() {
    this.commit("cc");
  }

  isCommitKey(event) {
    return event.key === "Enter" || event.key === "," || event.key === ";";
  }

  /** Moves typed addresses from the input into pills. */
  commit(list) {
    const draftKey = list === "to" ? "toDraft" : "ccDraft";
    const addresses = splitAddresses(this[draftKey]);
    if (!addresses.length) {
      return;
    }
    this[list] = this.addUnique(this[list], addresses);
    this[draftKey] = "";
    this.sendError = null;
  }

  addUnique(current, addresses) {
    const seen = new Set(current.map((r) => r.address.toLowerCase()));
    const next = [...current];
    addresses.forEach((address) => {
      if (!seen.has(address.toLowerCase())) {
        seen.add(address.toLowerCase());
        next.push(this.recipient(address));
      }
    });
    return next;
  }

  handleRemoveTo(event) {
    const address = event.detail.item.name;
    this.to = this.to.filter((r) => r.address !== address);
  }

  handleRemoveCc(event) {
    const address = event.detail.item.name;
    this.cc = this.cc.filter((r) => r.address !== address);
  }

  handleAddSuggestion(event) {
    const address = event.currentTarget.dataset.address;
    const info = this.suggestions.find((s) => s.address === address);
    this.to = [
      ...this.to.filter((r) => r.address !== address),
      this.recipient(address, info && { label: info.label })
    ];
    this.suggestions = this.suggestions.filter((s) => s.address !== address);
  }

  handleShowCc() {
    this.showCc = true;
  }

  // ---------- message ----------

  handleSubject(event) {
    this.subject = event.target.value;
  }

  handleBody(event) {
    this.body = event.target.value;
  }

  // ---------- send ----------

  /**
   * Keeps focus where it is when Cancel or Send is pressed. Otherwise the To or Cc
   * input blurs on mousedown, its typed text becomes a pill, the form grows and the
   * button moves before mouseup, so the click is lost. handleSend commits typed text.
   */
  handleActionMousedown(event) {
    event.preventDefault();
  }

  async handleSend() {
    this.commit("to");
    this.commit("cc");
    const problem = this.problem;
    if (problem) {
      this.sendError = problem;
      return;
    }
    this.sending = true;
    this.sendError = null;
    const toAddresses = this.to.map((r) => r.address);
    const ccAddresses = this.cc.map((r) => r.address);
    try {
      let message = null;
      if (this.emailOnly) {
        message = await sendEmailOnly({
          generationId: this._generationId,
          toAddresses,
          ccAddresses,
          subject: this.subject
        });
      } else {
        await emailDocument({
          generationId: this._generationId,
          toAddresses,
          ccAddresses,
          subject: this.subject,
          body: this.body
        });
      }
      this.sent = true;
      this.dispatchEvent(
        new CustomEvent("sent", {
          detail: {
            to: toAddresses,
            cc: ccAddresses,
            subject: this.subject,
            message
          }
        })
      );
    } catch (error) {
      this.sendError = `The e-mail was not sent: ${reduceError(error)}`;
    } finally {
      this.sending = false;
    }
  }

  /** Moves focus to the To field (the first field), for hosts that open the composer. */
  @api
  focus() {
    const input = this.template.querySelector("input.od-to-input");
    if (input) {
      input.focus();
    }
  }

  handleCancel() {
    this.dispatchEvent(new CustomEvent("cancel"));
  }

  get problem() {
    if (!this.to.length) {
      return "Add at least one recipient.";
    }
    const bad = [...this.to, ...this.cc].filter((r) => !r.valid);
    if (bad.length) {
      return `Check ${bad.length === 1 ? "this address" : "these addresses"}: ${bad
        .map((r) => r.address)
        .join(", ")}`;
    }
    if (this.to.length + this.cc.length > MAX_RECIPIENTS) {
      return `Send to at most ${MAX_RECIPIENTS} recipients at a time.`;
    }
    if (!String(this.subject || "").trim()) {
      return "Add a subject.";
    }
    return null;
  }

  // ---------- view ----------

  get toPills() {
    return this.pills(this.to);
  }

  get ccPills() {
    return this.pills(this.cc);
  }

  pills(list) {
    return list.map((r) => {
      const label =
        r.label === r.address ? r.address : `${r.label} <${r.address}>`;
      return r.valid
        ? { label, name: r.address }
        : {
            type: "icon",
            label,
            name: r.address,
            iconName: "utility:warning",
            alternativeText: `${r.address} is not a valid address`
          };
    });
  }

  /** "From:" line: the org-wide address, or the user when the configured one can't be used. */
  get fromLine() {
    if (this.fromAddress) {
      return `From: ${this.fromAddress}`;
    }
    return this.fromProblem ? `From: you (${this.fromProblem})` : "";
  }

  get hasTo() {
    return this.to.length > 0;
  }

  get hasCc() {
    return this.cc.length > 0;
  }

  get hasSuggestions() {
    return this.suggestions.length > 0;
  }

  get ccHidden() {
    return !this.showCc && !this.cc.length;
  }

  get sendDisabled() {
    return this.sending || this.loading;
  }

  get sendLabel() {
    return this.sending ? "Sending…" : "Send";
  }

  get sentSummary() {
    const cc = this.cc.length
      ? ` (cc ${this.cc.map((r) => r.address).join(", ")})`
      : "";
    return `Sent to ${this.to.map((r) => r.address).join(", ")}${cc}.`;
  }

  get attachmentLabel() {
    return this.fileName && !this.emailOnly ? `Attached: ${this.fileName}` : "";
  }

  get showBody() {
    return !this.emailOnly;
  }
}
