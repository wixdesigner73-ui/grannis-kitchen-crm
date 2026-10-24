import { describe, expect, it } from "vitest";
import { isSameOriginRequest } from "@/lib/request-origin";

const h = (init: Record<string, string>) => new Headers(init);

describe("isSameOriginRequest", () => {
  it("accepts an Origin that matches the Host", () => {
    expect(isSameOriginRequest(h({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true);
    expect(isSameOriginRequest(h({ origin: "https://crm.example.com", host: "crm.example.com" }))).toBe(true);
  });
  it("accepts the forwarded host behind the hosting proxy", () => {
    expect(isSameOriginRequest(h({ origin: "https://crm.example.com", host: "10.0.0.5:8080", "x-forwarded-host": "crm.example.com" }))).toBe(true);
  });
  it("refuses a different site", () => {
    expect(isSameOriginRequest(h({ origin: "https://evil.example", host: "crm.example.com" }))).toBe(false);
  });
  it("refuses a lookalike host or port", () => {
    expect(isSameOriginRequest(h({ origin: "https://crm.example.com.evil.test", host: "crm.example.com" }))).toBe(false);
    expect(isSameOriginRequest(h({ origin: "http://localhost:4000", host: "localhost:3000" }))).toBe(false);
  });
  it("refuses an unreadable Origin and the literal 'null'", () => {
    expect(isSameOriginRequest(h({ origin: "not a url", host: "crm.example.com" }))).toBe(false);
    expect(isSameOriginRequest(h({ origin: "null", host: "crm.example.com" }))).toBe(false);
  });
  it("with no Origin, only a same-origin fetch-metadata header is enough", () => {
    expect(isSameOriginRequest(h({ "sec-fetch-site": "same-origin", host: "x" }))).toBe(true);
    expect(isSameOriginRequest(h({ "sec-fetch-site": "cross-site", host: "x" }))).toBe(false);
    expect(isSameOriginRequest(h({ host: "x" }))).toBe(false);
  });
});
