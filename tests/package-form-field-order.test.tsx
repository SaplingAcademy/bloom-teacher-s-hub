// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt", setLang: vi.fn() }) }));
import { PackageFormModal } from "../src/components/bloom/PackageFormModal";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
let root: Root;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; root = createRoot(document.body.appendChild(document.createElement("div"))); });
afterEach(async () => { await act(async () => root.unmount()); });

const base = { name: "Inglês B1", price: 400, duration: 60, lessons: 4, method: "Pix", defaultInstallmentCount: null, contractMonths: 6 };
const fieldOrder = () => [...document.querySelectorAll('[id^="modal-pkg-"]')].map((el) => el.id.replace("modal-pkg-", ""))
  .filter((id, i, all) => all.indexOf(id) === i);
const open = (initialData: object | null) => act(async () => root.render(createElement(PackageFormModal, { isOpen: true, onClose: vi.fn(), onSave: vi.fn(), initialData } as never)));

describe("package modal field order", () => {
  it("edit (monthly, fixed period): model and value come right after the name, then the billing durations", async () => {
    await open({ ...base, frequency: "Monthly", billingDurationType: "fixed" });
    expect(fieldOrder().slice(0, 5)).toEqual(["name", "freq", "price", "duration-type", "contract-months"]);
    expect(fieldOrder().slice(5)).toEqual(["lessons", "duration", "methods"]);
  });
  it("create (default monthly, continuous): no contract months field, same order", async () => {
    await open(null);
    expect(fieldOrder()).toEqual(["name", "freq", "price", "duration-type", "lessons", "duration", "methods"]);
  });
  it("total course value: no billing-duration fields, installments keep their place", async () => {
    await open({ ...base, frequency: "total", billingDurationType: "continuous", defaultInstallmentCount: 3 });
    expect(fieldOrder()).toEqual(["name", "freq", "price", "lessons", "duration", "installments", "methods"]);
  });
});

describe("package modal: optional lessons and several payment methods", () => {
  const input = (id: string) => document.getElementById(`modal-pkg-${id}`) as HTMLInputElement;
  const type = (el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const chip = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-testid="package-methods"] button')].find((b) => b.textContent?.trim() === label)!;
  const submit = () => act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const render = (props: object) => act(async () => root.render(createElement(PackageFormModal, { isOpen: true, onClose: vi.fn(), ...props } as never)));

  it("create: lessons start empty, stay optional and are saved as null (never 0 or 4)", async () => {
    const onSave = vi.fn();
    await render({ onSave, initialData: null });
    expect(input("lessons").value).toBe("");
    expect(input("lessons").required).toBe(false);
    await act(async () => { type(input("name"), "Curso livre"); type(input("price"), "900,00"); type(input("duration"), "60"); });
    await submit();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].lessons).toBeNull();
    expect(onSave.mock.calls[0][0].method).toBe("Pix");
  });

  it("lessons tooltip explains the field", async () => {
    await render({ onSave: vi.fn(), initialData: null });
    expect(document.querySelector('button[aria-label="packageForm.noOfLessons"]')).not.toBeNull();
  });

  it("several methods (Permuta and the teacher's custom ones) are saved together; edit restores them", async () => {
    const onSave = vi.fn();
    await render({ onSave, initialData: null, extraMethods: ["Vale-presente"] });
    expect(chip("Permuta")).toBeTruthy();
    await act(async () => { chip("Permuta").click(); });
    await act(async () => { chip("Vale-presente").click(); });
    await act(async () => { type(input("name"), "Mensal"); type(input("price"), "400,00"); type(input("duration"), "60"); type(input("lessons"), "8"); });
    await submit();
    const saved = onSave.mock.calls[0][0];
    expect(saved.method).toBe("Pix | Barter | Vale-presente");
    expect(saved.lessons).toBe(8);

    await render({ onSave: vi.fn(), initialData: { ...base, method: saved.method, lessons: null } });
    expect(chip("Pix").getAttribute("aria-checked")).toBe("true");
    expect(chip("Permuta").getAttribute("aria-checked")).toBe("true");
    expect(chip("Vale-presente").getAttribute("aria-checked")).toBe("true");
    expect(input("lessons").value).toBe("");
  });

  it("at least one method is required", async () => {
    const onSave = vi.fn();
    await render({ onSave, initialData: null });
    await act(async () => { chip("Pix").click(); });
    await act(async () => { type(input("name"), "Sem meio"); type(input("price"), "100,00"); type(input("duration"), "60"); });
    await submit();
    expect(onSave).not.toHaveBeenCalled();
    expect(document.getElementById("modal-pkg-methods-error")).not.toBeNull();
  });

  it("'Valor Total' is now 'Curso - valor total' (same billing value)", async () => {
    await render({ onSave: vi.fn(), initialData: { ...base, frequency: "total", defaultInstallmentCount: 3 } });
    expect(document.getElementById("modal-pkg-freq")!.textContent).toContain("Curso - valor total");
  });
});
