import test from "node:test";
import assert from "node:assert/strict";
import { parseTesselaneDom, TesselaneDomSyntaxError } from "tesselane/dom";

export const example = [
  'Section[maxWidth="1280"]',
  '  Layout1[]',
  '    "1 1",',
  '    "2 2",',
  '    R1[c/s:c/c text-base:xl]',
  '      +[s/c p-2/2/3/2]',
  '        +[s/c p-2/2/3/2]',
  '          +[s/c p-2/2/3/2]',
  '            Heading2[] "タイトル"',
  '            Detail[c/s:c/c text-base:xl] "ここにテキストが入る"',
  '          +[]',
  '            Detail[] "ここにテキストが入る"',
  '            Detail[] "ここにテキストが入る"',
  '        -[]',
  '          +[]',
  '            Media[] src="/images/01.webp"',
  '            Detail[] "ここにテキストが入る"',
  '          +[]',
  '            Detail[] "ここにテキストが入る"',
  '            Detail[] "ここにテキストが入る"',
  '    R2[]',
  '      +[]',
  '        Heading2[] "タイトル"',
  '        Detail[] "ここにテキストが入る"',
].join('\n');

test("parses the complete requested syntax into a UI-independent AST", () => {
  const ast = parseTesselaneDom(example);
  const section = ast.children[0];
  const layout = section.children[0];
  assert.equal(section.name, "Section");
  assert.equal(section.attributes.maxWidth, "1280");
  assert.deepEqual(layout.gridRows, [["1", "1"], ["2", "2"]]);
  assert.deepEqual(layout.children.map((node) => node.name), ["R1", "R2"]);
  assert.deepEqual(layout.children[0].classes, ["c/s:c/c", "text-base:xl"]);
});

test("preserves attributes, quoted brackets, Japanese, and escaped strings", () => {
  const ast = parseTesselaneDom('\n    Section[title="[説明]"]\n      Heading2[] "日本語\\n\\\"引用\\\""\n\n      Media[alt="写真" src="/a.webp"]\n');
  assert.equal(ast.children[0].attributes.title, "[説明]");
  assert.equal(ast.children[0].children[0].text, '日本語\n"引用"');
  assert.equal(ast.children[0].children[1].attributes.alt, "写真");
});

test("diagnoses invalid syntax, indentation, unsafe attributes, and grid geometry", () => {
  for (const source of [
    'Unknown[]', 'Heading2[', 'Detail[] "unfinished', 'Detail[] "bad\\q"',
    'Section[]\n\tDetail[]', 'Section[]\n  +[]\n     Detail[]',
    'Section[]\n  +[]\n Detail[]', 'Detail[foo="bar"]',
    'Detail[onClick="evil"]', 'Detail[dangerouslySetInnerHTML="x"]',
    'Detail[id="a" id="b"]', 'Media[] "text"',
    'Media[]\n  Detail[]', 'Section[maxWidth="NaN"]',
    'Heading2[maxWidth="10"]', 'R1[]',
    'Layout1[]\n  "1 1",\n  "2",\n  R1[]\n  R2[]',
    'Layout1[]\n  "1 2",\n  "2 1",\n  R1[]\n  R2[]',
    'Layout1[]\n  "1",\n  R1[]\n  R1[]',
    'Layout1[]\n  "1",\n  R2[]',
    'Layout1[]\n  "1",', 'Layout1[]\n  R1[]\n  R1[]',
    'Layout1[]\n  "bad",', 'Layout1[]\n  "1"',
  ]) {
    assert.throws(() => parseTesselaneDom(source), (error) => {
      assert.ok(error instanceof TesselaneDomSyntaxError);
      assert.match(error.message, /line \d+/);
      return true;
    }, source);
  }
});

test("parser handles deep nesting iteratively", () => {
  const ast = parseTesselaneDom(Array.from({ length: 1000 }, (_, index) =>
    "  ".repeat(index) + "+[]"
  ).join("\n"));
  let node = ast.children[0];
  let depth = 0;
  while (node) { depth++; node = node.children[0]; }
  assert.equal(depth, 1000);
});

test("diagnoses removed spellings at the authored line with their migrations", () => {
  assert.throws(() => parseTesselaneDom('Section[]\n  Heading[] "title"'), /line 2: Heading\[\] was removed.*Heading2\[\]/);
  assert.throws(() => parseTesselaneDom('Section[]\n  Wrapper[p-4]'), /line 2: Wrapper\[\] was removed.*\+\[\]/);
  for (const sign of ["+", "-"]) {
    assert.throws(() => parseTesselaneDom(sign + "list[]"), /line 1: .*list\[\] was removed.*List\[\].*Li\[\]/);
  }
});
