// When an agent writes standalone question inputs (e.g. Card("Staging", [Radio($choice, ...)]))
// without wrapping them in Form([...]), their selections normally mutate local state and never
// reach the composer. If a block has no Form, no Button, and no Send action, and none of its
// form fields' bound states are read anywhere else in the program (not a calculator or live
// filter), wrap the block's fields in an implicit Form so picks stage into the user's message.
import type { Expr, Program } from "../core/ast";
import { COMPONENTS, type ComponentName } from "../core/catalog";
import { formFields } from "../core/form";
import type { Action, UiNode, Value } from "../core/types";

const COMPONENT_SPECS = new Map(Object.entries(COMPONENTS));

function isNode(value: Value): value is UiNode {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "node";
}

function isAction(value: Value): value is Action {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "action";
}

/** Walks `value` looking for any node matching `predicate`. */
function hasNode(value: Value, predicate: (node: UiNode) => boolean): boolean {
  if (Array.isArray(value)) return value.some((item) => hasNode(item, predicate));
  if (!isNode(value)) return false;
  if (predicate(value)) return true;
  return Object.values(value.props).some((prop) => hasNode(prop, predicate));
}

/** Whether `value` contains any Send action (e.g. Button("Submit", Send(...))). */
function hasSendAction(value: Value): boolean {
  if (Array.isArray(value)) return value.some(hasSendAction);
  if (isAction(value)) return value.type === "send";
  if (isNode(value)) return Object.values(value.props).some(hasSendAction);
  return false;
}

/** State names read anywhere outside a component's `binding` parameter (formulas, Text, Metric, etc.). */
function nonBindingStateReads(program: Program): ReadonlySet<string> {
  const reads = new Set<string>();
  const visit = (expr: Expr): void => {
    switch (expr.type) {
      case "literal":
      case "ident":
        return;
      case "state":
        reads.add(expr.name);
        return;
      case "template":
        for (const part of expr.parts) visit(part);
        return;
      case "list":
        for (const item of expr.items) visit(item);
        return;
      case "object":
        for (const entry of expr.entries) visit(entry.value);
        return;
      case "unary":
        visit(expr.operand);
        return;
      case "binary":
        visit(expr.left);
        visit(expr.right);
        return;
      case "conditional":
        visit(expr.test);
        visit(expr.then);
        visit(expr.else);
        return;
      case "member":
        visit(expr.object);
        return;
      case "index":
        visit(expr.object);
        visit(expr.index);
        return;
      case "arrow":
        visit(expr.body);
        return;
      case "method":
        visit(expr.object);
        for (const arg of expr.args) visit(arg);
        for (const arg of expr.named) visit(arg.value);
        return;
      case "call": {
        const spec = COMPONENT_SPECS.get(expr.name as ComponentName);
        expr.args.forEach((arg, index) => {
          const param = spec?.params[index];
          if (param?.kind === "binding" && arg.type === "state") return;
          visit(arg);
        });
        for (const arg of expr.named) {
          const param = spec?.params.find((p) => p.name === arg.name);
          if (param?.kind === "binding" && arg.value.type === "state") return;
          visit(arg.value);
        }
        return;
      }
    }
  };
  for (const decl of program.states) visit(decl.value);
  for (const decl of program.named.values()) visit(decl.value);
  for (const root of program.roots) visit(root);
  return reads;
}

/**
 * Wraps standalone, unobserved input fields in a `Form` node so selecting an
 * option stages into the composer instead of mutating dead local state.
 * Leaves calculators, filters, explicit `Form` blocks, and blocks with `Button`s
 * or `Send` actions untouched.
 */
export function withImplicitForm(program: Program, roots: readonly UiNode[]): readonly UiNode[] {
  if (roots.length === 0) return roots;
  if (hasNode(roots, (node) => node.type === "Form" || node.type === "Button")) return roots;
  if (hasSendAction(roots)) return roots;
  const fields = formFields({ kind: "node", type: "Form", key: "", props: { children: roots } });
  if (fields.length === 0) return roots;
  const reads = nonBindingStateReads(program);
  if (fields.some((field) => reads.has(field.name))) return roots;
  // Preserve the outermost Card frame when the root is a single Card.
  if (roots.length === 1 && roots[0].type === "Card" && Array.isArray(roots[0].props.children)) {
    const card = roots[0];
    return [
      {
        ...card,
        props: {
          ...card.props,
          children: [
            {
              kind: "node",
              type: "Form",
              key: `${card.key}:implicit-form`,
              props: { children: card.props.children },
            },
          ],
        },
      },
    ];
  }
  return [{ kind: "node", type: "Form", key: "implicit-form", props: { children: roots } }];
}
