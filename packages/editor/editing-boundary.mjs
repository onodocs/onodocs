import { dirname, relative, resolve, sep } from "node:path";
import { API } from "typescript/unstable/sync";
import * as ts from "typescript/unstable/ast";

const composition = new Set(["index.ts", "application.ts", "editor.ts", "collaboration.ts", "forms.ts", "template-editor.ts", "editor-designers.ts", "mail-merge.ts"]);
const imports = new Map([
  ["@onodocs/sdk", new Set(`
    BibliographyLibrary BibliographySource BibliographySourceEdit CellProperties ChartData CitationEdit CitationInstruction
    DocumentCell DocumentDifference DocumentDrawing DocumentEdit DocumentElement DocumentFragment DocumentGeometry DocumentImage DocumentLink DocumentParagraph
    DocumentParagraphStyle DocumentQuery DocumentReview DocumentReviewCommand DocumentRun DocumentSelection DocumentTable
    DocumentTextRange DocumentTheme DrawingShadow EquationBorderBoxProperties EquationBoxProperties
    EquationElement EquationScript EquationSpacingRule EquationTextStyle GeometryFragment ParagraphContent ParagraphProperties
    ParagraphPropertyPatch PropertyPatch QueryResults ReviewFilter ReviewIdentity TableBorder TableContent TextFormatting
    TemplateBinding templateTag textHighlightColors`.trim().split(/\s+/))],
  ["@onodocs/sdk/browser", new Set(["DocumentSource", "PageSource"])],
  ["@onodocs/sdk/forms", new Set(["createFormDefinition", "DocumentForm", "FormField", "FormIssue", "FormValidationError", "FormValue"])],
  ["@onodocs/canvas", new Set(["DocumentAttachment", "DocumentView", "createDocument"])],
]);

const root = resolve(import.meta.dirname, "src");
const config = resolve(import.meta.dirname, "tsconfig.json");
const errors = [];
function check(source, file) {
  function dependency(node, expression, names) {
    const specifier = expression && ts.isStringLiteralLikeNode(expression) ? expression.text : undefined;
    if (specifier?.startsWith("./") || specifier?.startsWith("../")) {
      const target = relative(root, resolve(dirname(source.fileName), specifier)).split(sep).join("/").replace(/\.js$/, ".ts");
      if (!target.startsWith("../") && target.endsWith(".ts") && !composition.has(target)) return;
    } else if (names?.length && names.every(name => imports.get(specifier)?.has(name))) return;
    const line = source.getLineAndCharacterOfPosition(node.end).line + 1;
    errors.push(`src/${file}:${line}: editing helpers cannot import ${specifier ?? "a computed module"}${names?.length ? ` (${names.join(", ")})` : ""}. Keep document I/O in composition.`);
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause, bindings = clause?.namedBindings;
      const names = !clause?.name && bindings && ts.isNamedImports(bindings) ? bindings.elements.map(item => (item.propertyName ?? item.name).text) : undefined;
      dependency(node, node.moduleSpecifier, names);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) dependency(node, node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) dependency(node, node.moduleReference.expression);
    else if (ts.isImportTypeNode(node)) dependency(node, ts.isLiteralTypeNode(node.argument) && node.argument.literal,
      !node.isTypeOf && node.qualifier && ts.isIdentifier(node.qualifier) ? [node.qualifier.text] : undefined);
    else if (ts.isCallExpression(node) && (ts.isImportExpression(node.expression) || ts.isIdentifier(node.expression) && node.expression.text === "require")) dependency(node, node.arguments[0]);
    node.forEachChild(visit);
  }
  source.forEachChild(visit);
}

const api = new API({ cwd: import.meta.dirname });
try {
  const snapshot = api.updateSnapshot({ openProjects: [config] });
  const { program } = snapshot.getProject(config);
  for (const path of api.parseConfigFile(config).fileNames) {
    const file = relative(root, path).split(sep).join("/");
    if (!composition.has(file)) check(program.getSourceFile(path), file);
  }
  snapshot.dispose();
} finally { api.close(); }
if (errors.length) throw new Error(`Editor boundary violations:\n${errors.join("\n")}`);
