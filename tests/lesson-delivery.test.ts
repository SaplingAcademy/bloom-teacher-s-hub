import { describe, expect, it } from "vitest";
import {
  lessonLocationView,
  normalizeDeliveryMode,
  showsMeetingLinkField,
  validMeetingUrl,
} from "../src/lib/lesson-delivery";
import {
  findInvalidMeetingUrl,
  formInputToPayload,
  rowToFormInput,
} from "../src/lib/student-schedules";

const slot = {
  weekday: "Monday",
  startTime: "09:00",
  duration: 60,
  deliveryMode: "Online" as const,
  locationLink: "",
};

describe("Modalidade das aulas: cadastro", () => {
  it("presencial sem link: salva sem exigir link e sem campo de link", () => {
    const s = { ...slot, deliveryMode: "In person" as const };
    expect(showsMeetingLinkField(s.deliveryMode)).toBe(false);
    expect(findInvalidMeetingUrl([s])).toBe(-1);
    expect(formInputToPayload(s, 0)).toMatchObject({
      delivery_mode: "In person",
      meeting_url: null,
    });
  });

  it("online sem link: link é opcional", () => {
    expect(showsMeetingLinkField("Online")).toBe(true);
    expect(findInvalidMeetingUrl([slot])).toBe(-1);
    expect(formInputToPayload(slot, 0)).toMatchObject({
      delivery_mode: "Online",
      meeting_url: null,
    });
  });

  it("online com link: valida e normaliza; link inválido continua bloqueado", () => {
    const s = { ...slot, locationLink: "meet.google.com/abc-defg-hij" };
    expect(formInputToPayload(s, 0).meeting_url).toBe("https://meet.google.com/abc-defg-hij");
    expect(findInvalidMeetingUrl([slot, { ...slot, locationLink: "sala 3" }])).toBe(1);
    expect(() => formInputToPayload({ ...slot, locationLink: "sala 3" }, 0)).toThrow();
  });

  it("online → presencial: o link não é apagado, só deixa de ser usado", () => {
    const online = { ...slot, locationLink: "https://zoom.us/j/1" };
    const inPerson = { ...online, deliveryMode: "In person" as const };
    expect(formInputToPayload(inPerson, 0)).toMatchObject({
      delivery_mode: "In person",
      meeting_url: "https://zoom.us/j/1",
    });
    expect(lessonLocationView(inPerson.deliveryMode, inPerson.locationLink)).toBeNull();
  });

  it("presencial → online: reutiliza o link anterior", () => {
    const inPerson = {
      ...slot,
      deliveryMode: "In person" as const,
      locationLink: "https://zoom.us/j/1",
    };
    const back = { ...inPerson, deliveryMode: "Online" as const };
    expect(formInputToPayload(back, 0).meeting_url).toBe("https://zoom.us/j/1");
    expect(lessonLocationView(back.deliveryMode, back.locationLink)).toEqual({
      kind: "join",
      url: "https://zoom.us/j/1",
    });
  });

  it("edição de aluno existente: carrega modalidade e link e preserva valores legados ao salvar", () => {
    const row = {
      id: "x",
      student_id: "s",
      weekday: "Tuesday",
      start_time: "10:00:00",
      end_time: "11:00:00",
      duration_minutes: 60,
    };
    const online = rowToFormInput({
      ...row,
      delivery_mode: "Online",
      meeting_url: "https://meet.google.com/a",
    });
    expect(online).toMatchObject({
      deliveryMode: "Online",
      locationLink: "https://meet.google.com/a",
    });
    // Legacy in-person row with an address in meeting_url: saving untouched does not fail nor erase it.
    const legacy = rowToFormInput({
      ...row,
      delivery_mode: "In person",
      meeting_url: "Av. Paulista, 1000",
    });
    expect(findInvalidMeetingUrl([legacy])).toBe(-1);
    expect(formInputToPayload(legacy, 0).meeting_url).toBe("Av. Paulista, 1000");
    // Untouched NULL mode keeps the existing Online default (no silent change).
    expect(rowToFormInput({ ...row, delivery_mode: null, meeting_url: null }).deliveryMode).toBe(
      "Online",
    );
  });
});

describe("Exibição do link na agenda", () => {
  it("só mostra 'Entrar na chamada' para aula online com link válido", () => {
    expect(lessonLocationView("Online", "https://zoom.us/j/1")).toEqual({
      kind: "join",
      url: "https://zoom.us/j/1",
    });
    expect(lessonLocationView("Online", "")).toBeNull();
    expect(lessonLocationView("Online", null)).toBeNull();
    expect(lessonLocationView("Online", "javascript:alert(1)")).toBeNull();
  });

  it("presencial nunca mostra link, mesmo com link salvo (não presume online pelo link)", () => {
    expect(lessonLocationView("In person", "https://zoom.us/j/1")).toBeNull();
    expect(lessonLocationView("In person", "zoom.us/j/1")).toBeNull();
    expect(lessonLocationView("in_person", "https://zoom.us/j/1")).toBeNull();
    expect(lessonLocationView("In person", "Av. Paulista, 1000")).toEqual({
      kind: "place",
      text: "Av. Paulista, 1000",
    });
  });

  it("normaliza a modalidade sem alterar o padrão existente", () => {
    expect(normalizeDeliveryMode("In person")).toBe("In person");
    expect(normalizeDeliveryMode("presencial")).toBe("In person");
    expect(normalizeDeliveryMode(null)).toBe("Online");
    expect(validMeetingUrl("ftp://x.com")).toBeNull();
  });
});
