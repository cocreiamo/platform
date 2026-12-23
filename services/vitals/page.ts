import { VITALS } from "./records.ts";

export interface Speed { page: string; name: string; value: number; visits: number }
export interface Fault { page: string; name: string; place: string | null; browsers: string; times: number; last: number }

const escape = (text: string) => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);
const shown = (name: string, value: number) => (name === "cls" ? value.toFixed(2) : value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`);
const LABELS = { lcp: "Contenuto visibile", inp: "Risposta ai clic", cls: "Salti della pagina", fcp: "Primo disegno", ttfb: "Risposta del server" };

const STYLE = `:root{color-scheme:light dark}body{font:16px/1.5 system-ui;max-width:64rem;margin:2rem auto;padding:0 1rem}
div{overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:.5rem .75rem;text-align:left;border-bottom:1px solid #8884}
.lento{font-weight:700;color:light-dark(#a11,#f88)}nav a{margin-right:1rem}nav a[aria-current]{font-weight:700}`;
const start = (title: string) => `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex">
<title>${escape(title)}</title><style>${STYLE}</style>`;
const links = (sites: string[], open?: string) => sites.map((each) => `<a href="/dashboard/${escape(each)}"${each === open ? ' aria-current="page"' : ""}>${escape(each)}</a>`).join("");

export const choice = (sites: string[]): string =>
    `${start("I tuoi siti")}<h1>I tuoi siti</h1>${sites.length === 0 ? "<p>Nessun sito da mostrare: non te ne è stato assegnato uno, o non ci sono ancora misure.</p>" : `<nav>${links(sites)}</nav>`}</html>`;

export function page(site: string, sites: string[], days: number, speeds: Speed[], faults: Fault[]): string {
    const measures = Object.keys(VITALS) as (keyof typeof VITALS)[];
    const pages = [...new Set(speeds.map((each) => each.page))];
    const cell = (path: string, name: keyof typeof VITALS) => {
        const found = speeds.find((each) => each.page === path && each.name === name);
        if (!found) return "<td>–</td>";
        const state = found.value <= VITALS[name] ? "bene" : "lento";
        return `<td class="${state}" title="${found.visits} misure">${shown(name, found.value)}${state === "lento" ? " ⚠" : ""}</td>`;
    };
    const date = (time: number) => new Date(time).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });
    return `${start(site)}${sites.length > 1 ? `<nav aria-label="Siti">${links(sites, site)}</nav>` : ""}
<h1>${escape(site)}</h1><nav><a href="?giorni=1">Oggi</a><a href="?giorni=7">7 giorni</a><a href="?giorni=30">30 giorni</a></nav>
<h2>Errori negli ultimi ${days} giorni</h2>${faults.length === 0 ? "<p>Nessun errore.</p>" : `<div><table><tr><th>Errore<th>Pagina<th>Dove<th>Browser<th>Volte<th>Ultimo</tr>${faults
        .map((each) => `<tr><td>${escape(each.name)}<td>${escape(each.page)}<td>${escape(each.place ?? "–")}<td>${escape(each.browsers)}<td>${each.times}<td>${date(each.last)}</tr>`).join("")}</table></div>`}
<h2>Velocità</h2><p>Tre visite su quattro vanno almeno così bene. ⚠ è oltre la soglia consigliata.</p>
${pages.length === 0 ? "<p>Ancora nessuna misura.</p>" : `<div><table><tr><th>Pagina${measures.map((name) => `<th>${LABELS[name]}`).join("")}</tr>${pages
        .map((path) => `<tr><td>${escape(path)}${measures.map((name) => cell(path, name)).join("")}</tr>`).join("")}</table></div>`}</html>`;
}
