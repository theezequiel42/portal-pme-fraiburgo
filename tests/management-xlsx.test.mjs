import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import * as xlsx from "../server/management-xlsx.mjs";

const records = [{
  received_at: "2026-11-03 09:00:00", group_label: "Educação", objective: "Objetivo 1",
  mode: "Estratégia", strategy: "01.02", problem: '  A & <B> "C" _x000D_  ',
  proposal: "=1+1\r\nAção\nSegunda linha\t🙂", justification: "@menção _x000D\uffff _x00AB\r",
  request_id: "12345678-abcd-4321-9876-123456789abc",
}, { received_at: null, group_label: "G", objective: "O", mode: "Geral",
  strategy: "", problem: "+texto", proposal: "-texto", justification: "",
  request_id: "12345678-abcd-4321-9876-123456789abd" }];
const check = String.raw`
import io, json, re, sys, xml.etree.ElementTree as ET, zipfile
ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    assert z.testzip() is None
    assert set(z.namelist()) == {'[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml',
        'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml'}
    book = ET.fromstring(z.read('xl/workbook.xml'))
    assert book.find('s:sheets/s:sheet', ns).attrib['name'] == 'Contribuições'
    sheet = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    assert not sheet.findall('.//s:f', ns)
    assert all('\r' not in (t.text or '') for t in sheet.findall('.//s:t', ns)), 'CR deve usar escape ST_Xstring'
    def value(c):
        assert c.attrib['t'] == 'inlineStr'
        return re.sub(r'_x([0-9a-fA-F]{4})_', lambda m: chr(int(m[1], 16)), c.find('s:is/s:t', ns).text or '')
    print(json.dumps([[value(c) for c in r] for r in sheet.findall('s:sheetData/s:row', ns)]))
`;

test("XLSX mantém colunas, texto, quebras e vazios sem fórmulas", () => {
  assert.equal(typeof xlsx.contributionsWorkbook, "function");
  const header = ["Recebido em (Brasília)", "Grupo de trabalho", "Objetivo", "Modalidade",
    "Estratégia", "Problema", "Proposta", "Justificativa", "Protocolo"];
  for (const input of [records, []]) {
    const run = spawnSync("python3", ["-c", check], { input: xlsx.contributionsWorkbook(input), encoding: "utf8" });
    assert.equal(run.status, 0, run.error?.message ?? run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [header, ...input.map((r) => [
      r.received_at ?? "", r.group_label, r.objective, r.mode, r.strategy,
      r.problem, r.proposal, r.justification, r.request_id,
    ])]);
  }
});

test("XLSX rejeita célula acima do limite sem cortar texto", () => {
  assert.equal(typeof xlsx.contributionsWorkbook, "function");
  assert.equal(xlsx.contributionsWorkbook([{ ...records[0], proposal: "x".repeat(32768) }]), null);
});

test("XLSX aceita até 253 quebras de linha por célula", () => {
  const proposal = "x\r\n".repeat(253) + "fim";
  assert.ok(Buffer.isBuffer(xlsx.contributionsWorkbook([{ ...records[0], proposal }])));
  assert.equal(xlsx.contributionsWorkbook([{ ...records[0], proposal: `${proposal}\n` }]), null);
});
