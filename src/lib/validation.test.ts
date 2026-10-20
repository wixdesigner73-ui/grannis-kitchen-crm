import { describe, expect, it } from "vitest";
import {
  decimalField,
  emailField,
  firstFailure,
  futureDateTimeField,
  idField,
  idListField,
  isValidId,
  keyField,
  loginSchema,
  parseOrderRows,
  textField,
  wholeNumberField,
} from "@/lib/validation";

const value = <T>(r: { ok: boolean; value?: T; error?: string }) => (r.ok ? r.value : `ERROR: ${r.error}`);

describe("wholeNumberField", () => {
  it.each([
    ["12", 12],
    [" 12 ", 12],
    ["0", 0],
    ["-0", 0],
    [12, 12],
    ["1000", 1000],
  ])("accepts %j", (raw, expected) => {
    expect(value(wholeNumberField(raw, "N", 0, 1000))).toBe(expected);
  });

  it.each(["abc", "1.5", "1e3", "NaN", "Infinity", "--1", "1,000", "0x10", "١٢", "1 2", "99999999999999999999"])("rejects %j", (raw) => {
    expect(wholeNumberField(raw, "N", 0, 1_000_000).ok).toBe(false);
  });

  it("rejects numbers outside the range, naming the limits", () => {
    expect(value(wholeNumberField("-1", "Duration", 0, 86400))).toBe("ERROR: Duration must be between 0 and 86400.");
    expect(value(wholeNumberField("86401", "Duration", 0, 86400))).toBe("ERROR: Duration must be between 0 and 86400.");
    expect(wholeNumberField(Number.NaN, "N", 0, 10).ok).toBe(false);
  });

  it("blank is null, or an error when required", () => {
    expect(value(wholeNumberField("", "N", 0, 10))).toBeNull();
    expect(value(wholeNumberField(null, "N", 0, 10))).toBeNull();
    expect(value(wholeNumberField("  ", "N", 0, 10, { required: true }))).toBe("ERROR: N is required.");
  });

  it("allows negatives only when the range does", () => {
    expect(value(wholeNumberField("-5", "N", -10, 10))).toBe(-5);
  });
});

describe("decimalField", () => {
  it.each([["0", 0], ["12.5", 12.5], ["1200.00", 1200], [" 99.99 ", 99.99]])("accepts %j", (raw, expected) => {
    expect(value(decimalField(raw, "Price", 0, 10_000_000))).toBe(expected);
  });
  it.each(["abc", "1.234", "1e5", "NaN", ".5", "5.", "--1", "1,5"])("rejects %j", (raw) => {
    expect(decimalField(raw, "Price", 0, 10_000_000).ok).toBe(false);
  });
  it("enforces the range", () => {
    expect(decimalField("-1", "Price", 0, 100).ok).toBe(false);
    expect(decimalField("100.01", "Price", 0, 100).ok).toBe(false);
    expect(decimalField("100", "Price", 0, 100).ok).toBe(true);
  });
});

describe("textField", () => {
  it("trims and limits length", () => {
    expect(value(textField("  hello  ", "Name", { max: 10 }))).toBe("hello");
    expect(value(textField("x".repeat(11), "Name", { max: 10 }))).toBe("ERROR: Name must be at most 10 characters.");
  });
  it("blank is null or required", () => {
    expect(value(textField("   ", "Note", { max: 10 }))).toBeNull();
    expect(value(textField("", "Name", { max: 10, required: true }))).toBe("ERROR: Name is required.");
  });
  it("rejects non-text (for example an uploaded file in a text field)", () => {
    expect(textField({}, "Name", { max: 10 }).ok).toBe(false);
  });
});

describe("ids and keys", () => {
  it.each(["cmvgnah8q000xuwuc805oudnm", "abc-123_DEF", "a"])("accepts the id %j", (id) => {
    expect(isValidId(id)).toBe(true);
  });
  it.each(["", " ", "a b", "a/b", "a'b", "x".repeat(65), "'; DROP TABLE x;--", 5, null, undefined])("rejects the id %j", (id) => {
    expect(isValidId(id)).toBe(false);
  });
  it("idField and idListField", () => {
    expect(idField("abc", "Agent").ok).toBe(true);
    expect(value(idField("", "Agent"))).toBe("ERROR: Agent is missing or not valid.");
    expect(value(idListField(["a", "b", "a"], "customer", 10))).toEqual(["a", "b"]);
    expect(value(idListField([], "customer", 10))).toBe("ERROR: Select at least one customer.");
    expect(value(idListField(["a", "b b"], "customer", 10))).toBe("ERROR: A selected customer is not valid.");
    expect(value(idListField(["a", "b", "c"], "customer", 2))).toBe("ERROR: Too many selections (at most 2).");
  });
  it("keyField accepts status keys only", () => {
    expect(keyField("NO_ANSWER", "Status").ok).toBe(true);
    expect(keyField("no_answer", "Status").ok).toBe(false);
    expect(keyField("A", "Status").ok).toBe(false);
    expect(keyField("X".repeat(51), "Status").ok).toBe(false);
    expect(keyField(undefined, "Status").ok).toBe(false);
  });
});

describe("emailField", () => {
  it("lower-cases and validates", () => {
    expect(value(emailField(" Sara@Grannis.Kitchen ", "Email"))).toBe("sara@grannis.kitchen");
    expect(emailField("not-an-email", "Email").ok).toBe(false);
    expect(emailField("a@b", "Email").ok).toBe(false);
    expect(emailField("a".repeat(250) + "@x.com", "Email").ok).toBe(false);
  });
  it("blank is null or required", () => {
    expect(value(emailField("", "Email"))).toBeNull();
    expect(value(emailField("", "Email", { required: true }))).toBe("ERROR: Email is required.");
  });
});

describe("firstFailure", () => {
  it("returns the first error, or null", () => {
    expect(firstFailure(textField("ok", "A", { max: 5 }), wholeNumberField("x", "B", 0, 5), wholeNumberField("y", "C", 0, 5))).toBe("B must be a whole number.");
    expect(firstFailure(textField("ok", "A", { max: 5 }))).toBeNull();
  });
});

describe("parseOrderRows (the call form's parallel lists)", () => {
  const NEW = "__new__";
  it("accepts catalogue and new-product rows", () => {
    const r = parseOrderRows(["prod1", NEW], ["2", "1"], ["", "Special oats"], ["", "850"], NEW);
    expect(value(r)).toEqual([
      { productId: "prod1", quantity: 2, newProductName: null, newProductPrice: null },
      { productId: NEW, quantity: 1, newProductName: "Special oats", newProductPrice: 850 },
    ]);
  });
  it("ignores empty rows and nameless new rows, as before", () => {
    expect(value(parseOrderRows(["", NEW], ["1", "1"], ["", " "], ["", ""], NEW))).toEqual([]);
  });
  it("rejects bad quantities and prices instead of guessing", () => {
    expect(parseOrderRows(["prod1"], ["0"], [""], [""], NEW).ok).toBe(false);
    expect(parseOrderRows(["prod1"], ["abc"], [""], [""], NEW).ok).toBe(false);
    expect(parseOrderRows(["prod1"], ["1001"], [""], [""], NEW).ok).toBe(false);
    expect(parseOrderRows([NEW], ["1"], ["Oats"], ["-5"], NEW).ok).toBe(false);
    expect(parseOrderRows([NEW], ["1"], ["Oats"], ["abc"], NEW).ok).toBe(false);
    expect(parseOrderRows(["bad id!"], ["1"], [""], [""], NEW).ok).toBe(false);
  });
  it("caps the number of rows", () => {
    const ids = Array.from({ length: 51 }, () => "p");
    expect(parseOrderRows(ids, ids.map(() => "1"), ids.map(() => ""), ids.map(() => ""), NEW).ok).toBe(false);
  });
});

describe("futureDateTimeField", () => {
  const now = new Date("2026-10-19T10:00:00Z");
  it("accepts a reasonable follow-up time and blank", () => {
    expect(futureDateTimeField("2026-10-21T15:00", "Follow-up", now).ok).toBe(true);
    expect(value(futureDateTimeField("", "Follow-up", now))).toBeNull();
  });
  it("rejects nonsense, the long past and the far future", () => {
    expect(futureDateTimeField("tomorrow", "Follow-up", now).ok).toBe(false);
    expect(futureDateTimeField("2020-01-01T10:00", "Follow-up", now).ok).toBe(false);
    expect(futureDateTimeField("2030-01-01T10:00", "Follow-up", now).ok).toBe(false);
    expect(futureDateTimeField({}, "Follow-up", now).ok).toBe(false);
  });
});

describe("loginSchema (unchanged)", () => {
  it("needs an email and a password", () => {
    expect(loginSchema.safeParse({ email: "a@b.com", password: "x" }).success).toBe(true);
    expect(loginSchema.safeParse({ email: "nope", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "a@b.com", password: "" }).success).toBe(false);
  });
});
