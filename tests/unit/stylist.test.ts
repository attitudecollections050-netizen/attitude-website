import { describe, expect, it } from "vitest";
import { parseBudget, parseQuery, stylistLine } from "@/lib/assistant/stylist";

describe("smart stylist parser", () => {
  it("carnival brown cream 100k (female words)", () => {
    expect(parseQuery("Hi sis, I need a gown for carnival, brown cream 100k")).toMatchObject({ gender: "female", occasion: "carnival", colors: ["brown", "cream"], maxPrice: 100000, item: "gown", isShopping: true });
  });
  it("black/white male 100k", () => {
    expect(parseQuery("black/white male 100k")).toMatchObject({ gender: "male", colors: ["black", "white"], maxPrice: 100000, isShopping: true });
  });
  it("the long sentence that used to find nothing", () => {
    const q = parseQuery("I want to get a drip for carnival, brown and cream, my budget is 100k");
    expect(q).toMatchObject({ occasion: "carnival", colors: ["brown", "cream"], maxPrice: 100000, gender: null, isShopping: true });
  });
  it("male cloth words route to Jin, female cloth words to Haru", () => {
    expect(parseQuery("agbada for wedding").gender).toBe("male");
    expect(parseQuery("senator wear 80k").gender).toBe("male");
    expect(parseQuery("a skirt under 30k").gender).toBe("female");
    expect(parseQuery("something for babe").gender).toBe("female");
    expect(parseQuery("drip for my guy").gender).toBe("male");
    expect(parseQuery("women's sneakers").gender).toBe("female");
    expect(parseQuery("men's sneakers").gender).toBe("male");
  });
  it("budgets in every format", () => {
    expect(parseBudget("100k")).toBe(100000);
    expect(parseBudget("under ₦85,000")).toBe(85000);
    expect(parseBudget("1.5m")).toBe(1500000);
    expect(parseBudget("budget 45000")).toBe(45000);
    expect(parseBudget("N30000")).toBe(30000);
    expect(parseBudget("size 12")).toBeNull();
  });
  it("colour synonyms", () => {
    expect(parseQuery("navy and burgundy").colors).toEqual(["blue", "wine"]);
    expect(parseQuery("off white top").colors).toEqual(["white"]);
  });
  it("non-shopping messages stay with the normal chat", () => {
    expect(parseQuery("how long is delivery to Abuja?").isShopping).toBe(false);
    expect(parseQuery("tell me a joke").isShopping).toBe(false);
  });
  it("replies in the stylist's voice", () => {
    expect(stylistLine({ gender: "female", occasion: "carnival", colors: ["brown", "cream"], maxPrice: 100000, item: null }, 3, "none")).toBe("Got you sis! For carnival brown & cream under 100k, I found 3 drips for you 💖");
    expect(stylistLine({ gender: "male", occasion: null, colors: ["black", "white"], maxPrice: 100000, item: null }, 3, "none")).toBe("Got you bro! Black & white male drips under 100k — I found 3 fits for you 🔥");
    expect(stylistLine({ gender: "male", occasion: null, colors: ["black"], maxPrice: 5000, item: null }, 0, "all")).toMatch(/connect you to WhatsApp/);
  });
});
