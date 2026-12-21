import assert from "node:assert/strict"
import test from "node:test"
import { applyLink, blockers, destinations, fitValue, formAddress, readForm, ruleFor, startAnswers, type FormField } from "./apply"

const field = (label: string, kind: FormField["kind"] = "text", more: Partial<FormField> = {}): FormField => ({ ref: "f1", kind, label, required: false, options: [], maxLength: null, ...more })
const profile = { fullName: "Robin Sample", firstName: "Robin", lastName: "Sample", email: "robin@example.com", phone: "+34 600 000 000", linkedin: "https://linkedin.com/in/robin-sample", cv: "cv", letter: "Dear team" }

test("plain fields are recognised in several languages", () => {
  for (const [label, kind, key] of [["First name *", "text", "firstName"], ["Prénom", "text", "firstName"], ["Nom", "text", "lastName"], ["Email *", "email", "email"], ["Adresse e-mail", "text", "email"], ["Phone number", "tel", "phone"], ["LinkedIn profile", "url", "linkedin"], ["Resume/CV *", "file", "cv"], ["Lettre de motivation", "file", "letter"], ["Cover letter", "textarea", "letter"], ["الاسم الكامل", "text", "fullName"]] as const) assert.equal(ruleFor(field(label, kind)), key, label)
  for (const label of ["Company name", "Manager's email address", "Why do you want this phone job?", "Name of a reference"]) assert.equal(ruleFor(field(label)), null, label)
})

test("private and personal questions are never answered automatically", () => {
  const saved = [{ id: "1", question: "Gender", answer: "x" }, { id: "2", question: "Passport number", answer: "x" }]
  for (const label of ["Passport number", "Social security number", "Password", "IBAN", "Gender", "Date of birth", "Do you have a disability?", "رقم الجواز"]) {
    assert.equal(startAnswers([field(label)], { ...profile }, saved).f1.value, null, label)
  }
  assert.deepEqual(blockers([field("Credit card number", "text", { required: true })], { f1: { value: "4111", source: "you" } }), [{ ref: "f1", reason: "private" }])
})

test("answers only fit where they can be true", () => {
  assert.equal(fitValue(field("Notice", "select", { options: ["1 month", "3 Months"] }), "3 months"), "3 Months")
  assert.equal(fitValue(field("Notice", "select", { options: ["1 month"] }), "2 months"), null)
  assert.equal(fitValue(field("Site", "url"), "javascript:alert(1)"), null)
  assert.equal(fitValue(field("I agree", "checkbox"), "yes"), null) // consent is only ever given by the person
  assert.equal(startAnswers([field("CV", "file")], profile, []).f1.value, "cv")
  assert.equal(startAnswers([field("Cover letter", "textarea")], profile, []).f1.value, "Dear team")
  assert.deepEqual(blockers([field("Why?", "textarea", { required: true, maxLength: 3 })], { f1: { value: "long", source: "you" } }), [{ ref: "f1", reason: "too_long" }])
})

test("only a link to the same site or a known hiring site is followed", () => {
  const page = "https://careers.example.com/jobs/1"
  assert.equal(applyLink(page, [{ url: "https://evil.example.net/apply", text: "Apply now" }, { url: "https://jobs.lever.co/example/1", text: "Apply" }]), "https://jobs.lever.co/example/1")
  assert.equal(applyLink(page, [{ url: "https://lever.co.evil.example.net/x", text: "Apply" }, { url: "javascript:1", text: "Apply" }, { url: "https://careers.example.com/blog", text: "Blog" }]), null)
  assert.equal(formAddress("https://jobs.lever.co/example/123"), "https://jobs.lever.co/example/123/apply")
  assert.deepEqual(destinations(page, { action: "https://forms.example.net/x" }), ["careers.example.com", "forms.example.net"])
})

test("labels lose control characters and hidden direction marks", () => {
  const form = readForm.parse({ title: "x", fields: [{ ref: "f1", kind: "text", label: "Name\u202e\u200b\n drow", required: true }], submit: "Send", hidden: 0, password: false, captcha: false })
  assert.equal(form.fields[0].label, "Name drow")
})
