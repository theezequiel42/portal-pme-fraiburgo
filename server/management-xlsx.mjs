import { strToU8, zipSync } from "fflate";

const columns = [
  ["received_at", "Recebido em (Brasília)"], ["group_label", "Grupo de trabalho"],
  ["objective", "Objetivo"], ["mode", "Modalidade"], ["strategy", "Estratégia"],
  ["problem", "Problema"], ["proposal", "Proposta"], ["justification", "Justificativa"],
  ["request_id", "Protocolo"],
];
const sheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const officeRel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageNs = "http://schemas.openxmlformats.org/package/2006";
export const xlsxContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
// An escaped character starts with an underscore and can complete a preceding
// escape-like prefix. Protect both literal and newly formed tokens in one pass.
const xstringControls = "\\u0000-\\u0008\\u000b-\\u001f\\ufffe\\uffff";
const specialText = new RegExp(`_(?=x[0-9a-fA-F]{4}[_${xstringControls}])|[&<>${xstringControls}]`, "g");
const escapedText = (text) => text.replace(specialText, (char) =>
  entities[char] ?? `_x${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`);

function exceedsCellLimits(text) {
  return text.length > 32767 || (text.match(/\r\n|[\r\n]/g)?.length ?? 0) > 253;
}

export function contributionsWorkbook(records) {
  const rows = [columns.map(([, label]) => label),
    ...records.map((record) => columns.map(([key]) => record[key] ?? ""))];
  if (rows.some((row) => row.some(exceedsCellLimits))) return null;
  const data = rows.map((row, i) => `<row r="${i + 1}">${row.map((text, j) =>
    `<c r="${"ABCDEFGHI"[j]}${i + 1}" t="inlineStr"><is><t xml:space="preserve">${escapedText(text)}</t></is></c>`,
  ).join("")}</row>`).join("");
  const parts = {
    "[Content_Types].xml": `<Types xmlns="${packageNs}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${xlsxContentType}.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${packageNs}/relationships"><Relationship Id="rId1" Type="${officeRel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${sheetNs}" xmlns:r="${officeRel}"><sheets><sheet name="Contribuições" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageNs}/relationships"><Relationship Id="rId1" Type="${officeRel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${sheetNs}"><sheetData>${data}</sheetData></worksheet>`,
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [
    name, strToU8(`<?xml version="1.0" encoding="UTF-8"?>${xml}`),
  ])), { level: 3 }));
}
