import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

/**
 * Static import graph of the game package, built with the TypeScript compiler API.
 * It answers "who imports this exported value?" for every module under `assets/scripts/`.
 *
 * Covered import forms: named/default imports, re-export chains (`export { x } from`,
 * `import { x } …; export { x }`, `export * from`; a re-export alias counts as imported only when
 * someone imports it from the re-exporting file), namespace imports and `await import()` of a relative
 * module. The last two cannot be resolved per name, so every export whose name appears as a word in
 * the importing file counts as imported by it.
 */

export interface ExportedValue {
  /** Path relative to the game package, `/`-separated (`assets/scripts/core/run/run-state.ts`). */
  file: string;
  name: string;
  /** Files (other than `file`) that import this value, relative paths. */
  importers: string[];
  /** True when the declaring file itself reads the value (beyond declaring/exporting it). */
  usedInOwnFile: boolean;
}

const GAME_ROOT = resolve(__dirname, "../..");
const RUNTIME_DIR = "assets/scripts/";

function rel(fileName: string): string {
  return relative(GAME_ROOT, fileName).split(sep).join("/");
}

function loadProgram(): ts.Program {
  const configPath = join(GAME_ROOT, "tsconfig.check.json");
  const config = ts.readConfigFile(configPath, (p) => readFileSync(p, "utf8"));
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    dirname(configPath),
  );
  return ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
  });
}

export function scanExportedValues(): ExportedValue[] {
  const program = loadProgram();
  const checker = program.getTypeChecker();
  const projectFiles = program
    .getSourceFiles()
    .filter(
      (sf) =>
        !sf.isDeclarationFile &&
        !rel(sf.fileName).startsWith("..") &&
        !sf.fileName.includes("node_modules"),
    );

  const resolveAlias = (sym: ts.Symbol): ts.Symbol =>
    sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;

  // final declaration symbol -> importer files
  const importersOf = new Map<ts.Symbol, Set<string>>();
  // "file::name" of re-export specifiers, and who imports them directly
  const directImporters = new Map<string, Set<string>>();
  const reexportEdges: Array<{ from: string; to: string }> = [];

  const addImporter = (target: ts.Symbol, importer: string): void => {
    const set = importersOf.get(target) ?? new Set<string>();
    set.add(importer);
    importersOf.set(target, set);
  };
  const addDirect = (key: string, importer: string): void => {
    const set = directImporters.get(key) ?? new Set<string>();
    set.add(importer);
    directImporters.set(key, set);
  };
  const moduleFile = (specifier: ts.Expression): ts.SourceFile | undefined => {
    const sym = checker.getSymbolAtLocation(specifier);
    const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
    return decl && ts.isSourceFile(decl) ? decl : undefined;
  };
  const markByWord = (target: ts.SourceFile, importer: ts.SourceFile): void => {
    const modSym = checker.getSymbolAtLocation(target);
    if (!modSym) return;
    const text = importer.getFullText();
    for (const exp of checker.getExportsOfModule(modSym)) {
      if (new RegExp(`\\b${exp.name}\\b`).test(text)) {
        addImporter(resolveAlias(exp), rel(importer.fileName));
        addDirect(
          `${rel(target.fileName)}::${exp.name}`,
          rel(importer.fileName),
        );
      }
    }
  };

  // `export { x } from './m'` and `import { x } from './m'; export { x }` both re-export m's x:
  // returns "m::x", or undefined when the specifier exports a value declared in this file.
  const reexportOrigin = (spec: ts.ExportSpecifier): string | undefined => {
    const exportDecl = spec.parent.parent;
    if (exportDecl.moduleSpecifier) {
      const target = moduleFile(exportDecl.moduleSpecifier);
      return target
        ? `${rel(target.fileName)}::${(spec.propertyName ?? spec.name).text}`
        : undefined;
    }
    const local = checker.getExportSpecifierLocalTargetSymbol(spec);
    const importDecl = local?.declarations?.[0];
    if (importDecl && ts.isImportSpecifier(importDecl)) {
      const target = moduleFile(
        importDecl.parent.parent.parent.moduleSpecifier,
      );
      return target
        ? `${rel(target.fileName)}::${(importDecl.propertyName ?? importDecl.name).text}`
        : undefined;
    }
    if (importDecl && ts.isImportClause(importDecl)) {
      const target = moduleFile(importDecl.parent.moduleSpecifier);
      return target ? `${rel(target.fileName)}::default` : undefined;
    }
    return undefined;
  };

  for (const sf of projectFiles) {
    const me = rel(sf.fileName);
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node)) {
        const target = moduleFile(node.moduleSpecifier);
        const clause = node.importClause;
        if (target && clause) {
          const targetRel = rel(target.fileName);
          if (clause.name) {
            const sym = checker.getSymbolAtLocation(clause.name);
            if (sym) addImporter(resolveAlias(sym), me);
            addDirect(`${targetRel}::default`, me);
          }
          const bindings = clause.namedBindings;
          if (bindings && ts.isNamedImports(bindings)) {
            for (const spec of bindings.elements) {
              const sym = checker.getSymbolAtLocation(spec.name);
              if (sym) addImporter(resolveAlias(sym), me);
              addDirect(
                `${targetRel}::${(spec.propertyName ?? spec.name).text}`,
                me,
              );
            }
          } else if (bindings && ts.isNamespaceImport(bindings)) {
            markByWord(target, sf);
          }
        }
      } else if (
        ts.isExportDeclaration(node) &&
        node.exportClause &&
        ts.isNamedExports(node.exportClause)
      ) {
        for (const spec of node.exportClause.elements) {
          const origin = reexportOrigin(spec);
          if (origin) {
            reexportEdges.push({
              from: `${me}::${spec.name.text}`,
              to: origin,
            });
          }
        }
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const target = moduleFile(node.arguments[0]);
        if (target) markByWord(target, sf);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  // A re-export of a re-export is used when its outermost alias is imported.
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of reexportEdges) {
      const outer = directImporters.get(edge.from);
      if (!outer) continue;
      for (const importer of outer) {
        const inner = directImporters.get(edge.to) ?? new Set<string>();
        if (!inner.has(importer)) {
          inner.add(importer);
          directImporters.set(edge.to, inner);
          changed = true;
        }
      }
    }
  }

  const readsInFile = (sf: ts.SourceFile, target: ts.Symbol): boolean => {
    let found = false;
    const visit = (node: ts.Node): void => {
      if (found) return;
      if (ts.isIdentifier(node)) {
        const parent = node.parent;
        const isDeclarationName =
          (ts.isVariableDeclaration(parent) ||
            ts.isFunctionDeclaration(parent) ||
            ts.isClassDeclaration(parent) ||
            ts.isEnumDeclaration(parent)) &&
          parent.name === node;
        if (!isDeclarationName && !ts.isExportSpecifier(parent)) {
          const sym = checker.getSymbolAtLocation(node);
          if (sym && resolveAlias(sym) === target) found = true;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    return found;
  };

  const result: ExportedValue[] = [];
  for (const sf of projectFiles) {
    const me = rel(sf.fileName);
    if (!me.startsWith(RUNTIME_DIR)) continue;
    const modSym = checker.getSymbolAtLocation(sf);
    if (!modSym) continue;
    for (const exp of checker.getExportsOfModule(modSym)) {
      const decl = exp.declarations?.[0];
      if (!decl) continue;
      const final = resolveAlias(exp);
      if (!(final.flags & ts.SymbolFlags.Value)) continue;
      // `export * from` members are checked in the file that declares them.
      if (decl.getSourceFile() !== sf) continue;
      const isReexport =
        ts.isExportSpecifier(decl) && reexportOrigin(decl) !== undefined;
      const importers = isReexport
        ? (directImporters.get(`${me}::${exp.name}`) ?? new Set<string>())
        : (importersOf.get(final) ?? new Set<string>());
      result.push({
        file: me,
        name: exp.name,
        importers: [...importers].filter((f) => f !== me).sort(),
        usedInOwnFile: !isReexport && readsInFile(sf, final),
      });
    }
  }
  return result.sort((a, b) =>
    `${a.file}::${a.name}`.localeCompare(`${b.file}::${b.name}`),
  );
}
