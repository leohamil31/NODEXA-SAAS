import { z } from "zod";
import { bad, notFound, type AppCtx } from "./http";
import { localDay, localMinutes, weekday, zoned } from "./time";

const slot = z.object({ start: z.number().int().min(0).max(1440), end: z.number().int().min(0).max(1440), breakStart: z.number().int().min(0).max(1440).default(0), breakEnd: z.number().int().min(0).max(1440).default(0) });
export const scheduleSchema = z.array(slot.nullable()).length(7).refine((w) => w.every((d) => !d || (d.start < d.end && d.breakStart <= d.breakEnd)), "Confira os horários: o fim precisa ser depois do início.");
type Week = z.infer<typeof scheduleSchema>;

const inShift = (d: Week[number], start: number, end: number) => !!d && start >= d.start && end <= d.end && !(d.breakEnd > d.breakStart && start < d.breakEnd && end > d.breakStart);

/** Horários livres de um barbeiro num dia para a duração do serviço. */
export async function freeSlots(c: AppCtx, professionalId: string, serviceId: string, day: string, ignoreId?: string) {
  const [pro, sv] = await Promise.all([c.db.professional.findUnique({ where: { id: professionalId } }), c.db.service.findUnique({ where: { id: serviceId } })]);
  if (!pro || !sv) throw notFound();
  const shift = (pro.schedule as Week)[weekday(day)];
  if (!shift) return [];
  const from = zoned(day, 0, c.tz), to = zoned(day, 1440, c.tz);
  const busy = await c.db.appointment.findMany({ where: { professionalId, status: { in: ["AGENDADO", "CONFIRMADO", "CONCLUIDO"] }, startsAt: { lt: to }, endsAt: { gt: from }, id: { not: ignoreId } } });
  const now = Date.now(), out: string[] = [];
  for (let m = shift.start; m + sv.durationMin <= shift.end; m += 15) {
    const a = zoned(day, m, c.tz), b = new Date(a.getTime() + sv.durationMin * 60_000);
    if (a.getTime() > now && inShift(shift, m, m + sv.durationMin) && !busy.some((x) => x.startsAt < b && x.endsAt > a)) out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }
  return out;
}

export const apptSchema = z.object({
  customerId: z.string({ error: "Escolha o cliente." }).min(1, "Escolha o cliente."),
  professionalId: z.string({ error: "Escolha o barbeiro." }).min(1, "Escolha o barbeiro."),
  serviceId: z.string({ error: "Escolha o serviço." }).min(1, "Escolha o serviço."),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Escolha o dia."),
  time: z.string({ error: "Escolha o horário." }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Escolha o horário."),
  notes: z.string().trim().max(500).default(""),
});

export async function saveAppointment(c: AppCtx, input: z.infer<typeof apptSchema>, id?: string) {
  const [pro, sv] = await Promise.all([c.db.professional.findUnique({ where: { id: input.professionalId } }), c.db.service.findUnique({ where: { id: input.serviceId } })]);
  if (!pro || !sv) throw notFound("Barbeiro ou serviço não encontrado.");
  const [h, m] = input.time.split(":").map(Number);
  const min = h * 60 + m;
  const startsAt = zoned(input.day, min, c.tz), endsAt = new Date(startsAt.getTime() + sv.durationMin * 60_000);
  if (!inShift((pro.schedule as Week)[weekday(input.day)], min, min + sv.durationMin)) throw bad(`${pro.name} não atende nesse horário.`);
  const { day: _d, time: _t, ...data } = input;
  if (!id) {
    if (startsAt.getTime() < Date.now() - 5 * 60_000) throw bad("Escolha um horário que ainda não passou.");
    if (!pro.active || !sv.active) throw bad("Barbeiro ou serviço inativo.");
    return c.db.appointment.create({ data: { ...data, tenantId: c.tid, startsAt, endsAt, priceCents: sv.priceCents } });
  }
  const old = await c.db.appointment.findUnique({ where: { id } });
  if (!old) throw notFound("Agendamento não encontrado.");
  if (old.status === "CONCLUIDO") throw bad("Um atendimento concluído não pode ser alterado.");
  const moved = old.startsAt.getTime() !== startsAt.getTime() || old.professionalId !== data.professionalId;
  if (moved && startsAt.getTime() < Date.now() - 5 * 60_000) throw bad("Escolha um horário que ainda não passou.");
  return c.db.appointment.update({
    where: { id },
    data: { ...data, startsAt, endsAt, priceCents: old.serviceId === sv.id ? old.priceCents : sv.priceCents, ...(moved ? { rescheduled: { increment: 1 }, status: "AGENDADO" as const } : {}) },
  });
}

/** Ocupação por dia da semana e hora nas últimas 8 semanas, só dentro do expediente. */
export async function occupancy(c: AppCtx) {
  const since = new Date(Date.now() - 56 * 86_400_000);
  const [pros, appts] = await Promise.all([
    c.db.professional.findMany({ where: { active: true } }),
    c.db.appointment.findMany({ where: { startsAt: { gte: since, lte: new Date() }, status: { in: ["AGENDADO", "CONFIRMADO", "CONCLUIDO"] } }, select: { startsAt: true, endsAt: true } }),
  ]);
  const cells: Record<string, { open: number; busy: number }> = {};
  for (const p of pros) (p.schedule as Week).forEach((d, wd) => {
    for (let h = 0; h < 24; h++) if (d && inShift(d, h * 60, h * 60 + 60)) (cells[`${wd}-${h}`] ??= { open: 0, busy: 0 }).open += 60 * 8;
  });
  for (const a of appts) {
    const wd = weekday(localDay(a.startsAt, c.tz));
    const s = localMinutes(a.startsAt, c.tz), e = s + (a.endsAt.getTime() - a.startsAt.getTime()) / 60_000;
    for (let h = Math.floor(s / 60); h * 60 < e; h++) { const x = cells[`${wd}-${h}`]; if (x) x.busy += Math.min(e, h * 60 + 60) - Math.max(s, h * 60); }
  }
  return { total: appts.length, cells: Object.entries(cells).map(([k, v]) => { const [wd, h] = k.split("-").map(Number); return { wd, h, pct: Math.min(100, Math.round((v.busy / v.open) * 100)) }; }) };
}
