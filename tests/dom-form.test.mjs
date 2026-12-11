import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneDom, renderTesselaneTree } from "@tesselane/react/dom";
import { parseFragment } from "../packages/react/node_modules/parse5/dist/index.js";
import { parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { createCssContext, generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { compileTesselaneModule } from "../packages/tesselane/dist/core/vite-dom.js";

function compiled(source, options) {
  const result = compileTesselaneTemplate(source, options);
  return { ...result, html: renderToStaticMarkup(renderTesselaneTree(result.tree)) };
}
const runtime = source => renderToStaticMarkup(renderTesselaneDom(parseTesselaneDom(source)));
const attr = (element, name) => element.attrs.find(item => item.name === name)?.value;
const tags = element => element.childNodes.filter(child => child.tagName).map(child => child.tagName);
const get = (node, tag) => [
  ...(node.tagName === tag ? [node] : []),
  ...node.childNodes?.flatMap(child => get(child, tag)) ?? [],
];

test("Form/Fieldset/Legend retain flow without Cmp-UI or a new layout container", () => {
  const source = [
    'Form[action-[/search?q=one&two=2] method-post enctype-multipart/form-data novalidate autocomplete-off target-blank]',
    '  Fieldset[disabled]',
    '    Legend[] "{Strong[]Group}"',
    '    -[gap-4]',
    '      Checkbox[name-terms value-agreed checked] "Agree"',
    '      Radio[name-ship checked] "Ship"',
    '      Radio[name-ship value-local] "Local"',
    '  Button[type="submit"] "Send"',
  ].join("\n");
  const { html, tree } = compiled(source);
  const document = parseFragment(html);
  const [form] = get(document, "form");
  const [fieldset] = get(form, "fieldset");
  assert.equal(tree.forms, true);
  assert.deepEqual(Object.fromEntries(form.attrs.map(a => [a.name, a.value])), {
    class: "ui ui-form", action: "/search?q=one&two=2", method: "post", enctype: "multipart/form-data",
    novalidate: "", autocomplete: "off", target: "_blank",
  });
  assert.deepEqual(tags(form), ["fieldset", "div"]);
  assert.deepEqual(tags(fieldset), ["legend", "div"]);
  assert.deepEqual(tags(fieldset.childNodes[0]), ["strong"]);
  assert.equal(attr(fieldset, "disabled"), "");
  assert.equal(get(form, "tsl-column").length + get(form, "tsl-row").length, 0);
  assert.equal(get(form, "div").filter(div => attr(div, "class") === "cmp-ui").length, 4);
  for (const label of get(fieldset, "label")) assert.deepEqual(tags(label), ["input", "span"]);
  const [checkbox, first, second] = get(form, "input");
  assert.deepEqual([attr(checkbox, "value"), attr(first, "value"), attr(second, "value")], ["agreed", undefined, "local"]);
  assert.deepEqual([attr(checkbox, "checked"), attr(first, "checked"), attr(second, "checked")], ["", "", undefined]);
  assert.match(html, /<button class="ui ui-button" type="submit">Send<\/button>/);
});

test("Input accepts all documented types, supports implicit/explicit labels and preserves initial values", () => {
  const types = ["text", "email", "password", "tel", "url", "number", "search", "date", "time",
    "datetime-local", "month", "week", "range", "color", "file", "hidden"];
  const source = [
    'Label[for-email] "{Icon[]mail}{Strong[]Email}"',
    'Input[id-email type-email name-email readonly aria-label="Email" value="hello@example.com"]',
    'Input[name-nickname] "お名前"',
    ...types.map(type => `Input[type-${type} name-${type}${type === "file" ? " accept-[image/*] multiple" : ""}]`),
    'Input[disabled="false" name-blank value-[]]',
  ].join("\n");
  const { html } = compiled(source);
  const document = parseFragment(html);
  const [explicit, implicit] = get(document, "label");
  const [first, nickname, ...others] = get(document, "input");
  assert.equal(attr(explicit, "for"), "email");
  assert.deepEqual(tags(explicit), ["svg", "strong"]);
  assert.equal(attr(first, "id"), "email");
  assert.equal(attr(first, "readonly"), "");
  assert.equal(attr(first, "value"), "hello@example.com");
  assert.equal(first.parentNode.tagName, "div");
  assert.deepEqual(tags(implicit), ["span", "input"]);
  assert.equal(attr(implicit, "for"), undefined);
  assert.equal(attr(nickname, "id"), undefined);
  assert.equal(attr(nickname, "type"), "text");
  assert.deepEqual(others.slice(0, types.length).map(input => attr(input, "type")), types);
  assert.equal(attr(others.at(-3), "accept"), "image/*");
  assert.equal(attr(others.at(-1), "value"), "");
  assert.equal(attr(others.at(-1), "disabled"), undefined);
});

test("Textarea keeps quoted label separate from editable default text and escapes it", () => {
  const source = [
    'Textarea[name-note rows-5 cols-20 maxlength-100 placeholder-[Say hello] value="\\nFirst & <b>\\nSecond"] "Write {Em[]here}"',
    'Textarea[name-blank value-[] aria-label="Other"]',
  ].join("\n");
  const { html } = compiled(source);
  assert.equal(runtime(source), html);
  const [labeled, blank] = get(parseFragment(html), "textarea");
  assert.deepEqual([attr(labeled, "rows"), attr(labeled, "cols"), attr(labeled, "maxlength")], ["5", "20", "100"]);
  assert.equal(attr(labeled, "value"), undefined);
  assert.equal(labeled.childNodes[0].value, "\nFirst & <b>\nSecond");
  assert.match(html, /<span>Write <em>here<\/em><\/span>/);
  assert.match(html, /First &amp; &lt;b&gt;/);
  assert.equal(blank.parentNode.tagName, "div");
  assert.equal(blank.childNodes.length, 0);
});

test("Select keeps native structure and handles empty, implicit, grouped and multiple defaults", () => {
  const source = [
    'Select[name-region required] "Region"',
    '  Option[value-[] selected disabled] "Choose"',
    '  Optgroup[label-関東 disabled]',
    '    Option[] "Tokyo"',
    '  Hr[]',
    '  Option[value-none] "None"',
    'Select[name-topics multiple]',
    '  Option[value-web selected] "Web"',
    '  Optgroup[label-Other]',
    '    Option[selected] "  Blue\\t   Sky  "',
    '    Option[value-photo] "Photo"',
    'Select[name-repeated]',
    '  Option[value-repeat] "First"',
    '  Option[value-repeat] "Second"',
  ].join("\n");
  const { html } = compiled(source);
  assert.equal(runtime(source), html);
  const document = parseFragment(html);
  const [single, many, duplicate] = get(document, "select");
  assert.deepEqual(tags(single), ["option", "optgroup", "hr", "option"]);
  const [blank, tokyo, none] = get(single, "option");
  assert.deepEqual([attr(blank, "value"), attr(tokyo, "value"), attr(none, "value")], ["", undefined, "none"]);
  assert.equal(attr(blank, "selected"), "");
  assert.equal(attr(blank, "disabled"), "");
  assert.equal(attr(get(single, "optgroup")[0], "disabled"), "");
  assert.deepEqual(get(many, "option").map(option => attr(option, "selected")), ["", "", undefined]);
  assert.deepEqual(get(duplicate, "option").map(option => attr(option, "selected")), [undefined, undefined]);
});

test("Form diagnostics reject invalid structure, misplaced attributes and unsafe or contradictory values", () => {
  const examples = [
    ['Form[]\n  +[]\n    Form[]', 3, /cannot be nested/],
    ['Select[]\n  Detail[] "x"', 2, /accepts only/],
    ['Optgroup[label-Regions]', 1, /direct child of Select/],
    ['Select[]\n  Optgroup[label-Regions]\n    Hr[]', 3, /only Option/],
    ['Select[]\n  Optgroup[]', 2, /requires label/],
    ['Option[] "orphan"', 1, /direct child/],
    ['Select[]\n  Option[] "{Icon[]mail}"', 2, /plain text/],
    ['Select[]\n  Option[] "x"\n    Detail[] "y"', 3, /cannot have children/],
    ['Fieldset[]\n  Input[]\n  Legend[] "Wrong"', 3, /first child/],
    ['Fieldset[]\n  Legend[] "First"\n  Legend[] "Second"', 3, /first child/],
    ['Label[] "One"\n  Input[]', 2, /cannot have child UI/],
    ['Textarea[]\n  Button[] "Oops"', 2, /cannot have child UI/],
    ['Button[] "Bad"\n  Form[]', 2, /inside Button/],
    ['Form[action-[javaSCRIPT:alert(1)]]', 1, /Invalid action/],
    ['Form[action="java\\nscript:alert(1)"]', 1, /Invalid action/],
    ['Form[action-[data:text/html,bad]]', 1, /Invalid action/],
    ['Form[method-put]', 1, /Invalid method/],
    ['Form[action=/submit]', 1, /complete double-quoted/],
    ['Input[type-checkbox]', 1, /Invalid type/],
    ['Input[type-button]', 1, /Invalid type/],
    ['Input[type-hidden] "Hidden"', 1, /cannot have a label/],
    ['Input[type-file value-sample.txt]', 1, /Invalid value/],
    ['Input[type-number min-[not-a-number]]', 1, /Invalid min/],
    ['Input[type-number step-0]', 1, /Invalid step/],
    ['Input[type-date min-2025-02-29]', 1, /Invalid min/],
    ['Input[pattern-[(]]', 1, /Invalid pattern/],
    ['Input[autocomplete-unknown]', 1, /Invalid autocomplete/],
    ['Input[placeholder-[]]', 1, /Invalid attribute or class/],
    ['Input[required disabled="no"]', 1, /Invalid boolean/],
    ['Input[id="a" id-b]', 1, /conflicting id/],
    ['Input[name-x name-x]', 1, /conflicting name/],
    ['Input[rows-5]', 1, /rows is not valid/],
    ['Textarea[cols-0]', 1, /Invalid cols/],
    ['Textarea[minlength-10 maxlength-5]', 1, /minlength cannot exceed/],
    ['Label[onclick="alert()"] "Click"', 1, /Unsupported DOM attribute/],
    ['Select[]\n  Option[value-foo selected] "Foo"\n  Option[value-bar selected] "Bar"', 3, /more than one selected/],
    ['Select[multiple]\n  Option[value-[] selected] "Empty"\n  Option[value-[]] "Also empty"', 2, /ambiguous duplicate value/],
  ];
  for (const [source, line, pattern] of examples) {
    assert.throws(() => compiled(source), error => error.line === line && pattern.test(error.message), source);
  }
  assert.throws(() => compileTesselaneModule("src/routes/index.tsx",
    'import { tesselane } from "@tesselane/react/dom"; export default tesselane`Form[method-put]`;'),
    /line 1: Form: Invalid method[^\n]+\nFile: src\/routes\/index\.tsx/);
});

test("Form attributes do not affect style identity or override configured classes", () => {
  const config = { rules: { "name-themed": { color: "blue" } } };
  const { resolve } = createCssContext(config);
  const { tree, html, styles } = compiled([
    'Section[]', '  Layout1[]', '    "1",', '    R1[maxWidth="1280"]',
    '      Form[]',
    '        Input[type-number min--1 max-10 id-one name-themed name-a p-2:4 ps-[3px] hover:text-red-500] "A"',
    '        Input[type-number min-0 max-20 id-two name-themed name-b p-2:4 ps-[3px] hover:text-red-500] "B"',
  ].join("\n"), { resolve });
  const inputs = get(parseFragment(html), "input");
  const style = attr(inputs[0], "data-tsl-style");
  assert.equal(tree.forms, true);
  assert.equal(attr(inputs[1], "data-tsl-style"), style);
  assert.match(attr(inputs[0], "class"), /name-themed/);
  assert.doesNotMatch(attr(inputs[0], "class"), /type-number|min--1|max-10|id-one|name-a/);
  const css = generateTesselaneCss(config, [], { dom: true, forms: true, styleSets: styles.values() });
  assert.match(css, /\.ui-auto-label/);
  assert.match(css, /@container body/);
  assert.match(css, /padding: 0\.625cqi/);
  assert.match(css, /padding-inline-start: 3px/);
  assert.match(css, /:hover/);
  assert.doesNotMatch(css, /\.name-a|\.name-b|\.min--1/);
  assert.doesNotMatch(generateTesselaneCss(undefined, [], { dom: true }), /\.ui-auto-label/);
});

test("forms compose with canonical Button, List and Table without invalid nesting", () => {
  const { html } = compiled([
    'Form[action-/contact method-post]', '  +[gap-4]',
    '    Input[type-email name-email required] "Email"',
    '    Button[type-submit flex-row gap-2] "{Icon[]mail}Send"',
    '    Button[type-reset] "Reset"', '    Button[] "Cancel"',
    'Table[]', '  Tr[]', '    Th[scope-row] "Email"', '    Td[]',
    '      Input[type-email name-email aria-label="Email"]',
    'List[]', '  Li[]', '    Checkbox[name-notice value-email] "Notify"',
    'Label[for-terms] "{Link[href-/rules]Rules}"',
  ].join("\n"));
  const document = parseFragment(html);
  assert.deepEqual(get(document, "button").map(button => attr(button, "type")), ["submit", "reset", "button"]);
  assert.equal(get(get(document, "td")[0], "input").length, 1);
  assert.equal(get(get(document, "li")[0], "input").length, 1);
  assert.equal(get(get(document, "label").at(-1), "a").length, 1);
  assert.throws(() => compiled('Link[href-/contact]\n  Form[]'), /cannot contain/);
  assert.throws(() => compiled('+list[]\n  +[]\n    Detail[] "Old"'), /[Ll]ist/);
});
