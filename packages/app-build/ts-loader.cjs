const ts = require("typescript");

module.exports = function (source) {
  const result = ts.transpileModule(source, {
    fileName: this.resourcePath,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
    reportDiagnostics: true,
  });
  const errors = result.diagnostics.filter(item => item.category === ts.DiagnosticCategory.Error);
  if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
    getCurrentDirectory: () => this.rootContext, getCanonicalFileName: path => path, getNewLine: () => "\n",
  }));
  return result.outputText;
};
