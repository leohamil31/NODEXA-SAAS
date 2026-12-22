export const brl = (c: number | null | undefined) => ((c ?? 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const n = (v: number | null | undefined, d = 3) => (v ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: d });
/** Data pura (sem hora), vinda do banco como meia-noite UTC. */
export const dmy = (s: string | null | undefined) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "");
export const dt = (s: string | null | undefined, o: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) => (s ? new Date(s).toLocaleString("pt-BR", o) : "");
export const hm = (s: string) => new Date(s).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
export const today = () => new Date().toLocaleDateString("en-CA");
export const addDays = (d: string, k: number) => new Date(Date.parse(d + "T00:00:00Z") + k * 864e5).toISOString().slice(0, 10);
export const longDay = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
export const minHm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const hmMin = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + (m || 0); };
export const ago = (s: string | null) => { if (!s) return "nunca"; const d = Math.floor((Date.now() - Date.parse(s)) / 864e5); return d <= 0 ? "hoje" : d === 1 ? "ontem" : `há ${d} dias`; };
export function waLink(phone: string, text = "") {
  const d = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length < 10) return "";
  return `https://wa.me/${d.length <= 11 ? "55" + d : d}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
