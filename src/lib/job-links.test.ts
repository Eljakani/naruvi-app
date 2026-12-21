import assert from "node:assert/strict"
import { test } from "node:test"
import { linksIn } from "./job-links"

test("links are found in lists and sentences, without the punctuation around them", () => {
  assert.deepEqual(
    linksIn("1. https://jobs.example.com/a/1\n- (see https://example.org/b), and [https://example.org/c]. <https://example.org/d>; https://example.org/e_(f)"),
    ["https://jobs.example.com/a/1", "https://example.org/b", "https://example.org/c", "https://example.org/d", "https://example.org/e_(f)"],
  )
})

test("the same posting is kept once and other schemes are ignored", () => {
  assert.deepEqual(linksIn("https://example.com/job/1 https://example.com/job/1/ https://example.com/job/1#apply javascript:alert(1) file:///etc/passwd"), ["https://example.com/job/1"])
  assert.deepEqual(linksIn("no links here"), [])
})
