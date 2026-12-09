import { test } from "node:test";
import assert from "node:assert/strict";
import { redactContacts, containsContact, CONTACT_REMOVED } from "./redact.ts";

test("email addresses are masked", () => {
  const r = redactContacts("Reach me at jane.doe@example.com any time.");
  assert.equal(r.text, `Reach me at ${CONTACT_REMOVED} any time.`);
  assert.equal(r.redactions, 1);
});

test("international phone with spaces is masked", () => {
  const r = redactContacts("Call +254 712 345 678 after lunch.");
  assert.equal(r.text, `Call ${CONTACT_REMOVED} after lunch.`);
  assert.equal(r.redactions, 1);
});

test("international phone with dashes and parentheses is masked", () => {
  const r = redactContacts("My number is +1 (202) 555-0143.");
  assert.equal(r.text, `My number is ${CONTACT_REMOVED}.`);
  assert.equal(r.redactions, 1);
});

test("local 10-digit phone, contiguous and spaced, is masked", () => {
  assert.equal(redactContacts("Text 0712345678 please.").redactions, 1);
  const spaced = redactContacts("Text 0712 345 678 please.");
  assert.equal(spaced.text, `Text ${CONTACT_REMOVED} please.`);
  assert.equal(spaced.redactions, 1);
  const dashed = redactContacts("Text 0712-345-678 please.");
  assert.equal(dashed.redactions, 1);
});

test("wa.me and Telegram links are masked", () => {
  const r = redactContacts("Message me on wa.me/254712345678 or https://t.me/janedoe");
  assert.equal(r.redactions, 2);
  assert.ok(!r.text.includes("wa.me"));
  assert.ok(!r.text.includes("t.me"));
});

test("normal text is untouched", () => {
  const samples = [
    "I need 10 pages by 2026-12-20, budget $178.",
    "The survey needs 100 participants over 10 minutes.",
    "Chapter 3 covers 1850-1900 in 42 pages.",
    "Please use the 7th edition, ISBN in the brief.",
    "My deadline is flexible — two weeks is fine.",
  ];
  for (const s of samples) {
    const r = redactContacts(s);
    assert.equal(r.text, s, s);
    assert.equal(r.redactions, 0, s);
    assert.equal(containsContact(s), false, s);
  }
});

test("multiple spans in one message are all masked and counted", () => {
  const r = redactContacts("Email a@b.co.ke, call 0712345678 or +254 700 111 222.");
  assert.equal(r.redactions, 3);
  assert.ok(!r.text.includes("@"));
  assert.ok(!r.text.includes("0712345678"));
});

test("redaction is idempotent", () => {
  const once = redactContacts("Call 0712345678.");
  const twice = redactContacts(once.text);
  assert.equal(twice.text, once.text);
  assert.equal(twice.redactions, 0);
});

test("containsContact agrees with the redactor", () => {
  assert.equal(containsContact("whatsapp me: wa.me/123456789"), true);
  assert.equal(containsContact("See the attached brief."), false);
  assert.equal(containsContact(""), false);
});

test("file names embedding an email are masked", () => {
  const r = redactContacts("jane@example.com_brief.pdf");
  assert.equal(r.text, `${CONTACT_REMOVED}_brief.pdf`);
  assert.equal(r.redactions, 1);
});
