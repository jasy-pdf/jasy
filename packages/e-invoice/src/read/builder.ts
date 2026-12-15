/**
 * Builds a model object from model paths (`lines[].vat.category`). Each `[]` step is paired with a
 * key - the XML element that occurrence came from - so the fields of one element land in one entry,
 * and entries keep document order.
 */
export class ModelBuilder {
  readonly root: Record<string, unknown> = {};
  private readonly entries = new Map<object, Map<string, Record<string, unknown>>>();

  /** `keys[i]` is the occurrence the i-th `[]` belongs to. `false` when the field already holds a value. */
  set(path: string, keys: readonly object[], value: unknown): boolean {
    const steps = path.split(".");
    let target = this.root;
    let prefix = "";
    let k = 0;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const list = step.endsWith("[]");
      const name = list ? step.slice(0, -2) : step;
      const last = i === steps.length - 1;
      prefix = prefix ? `${prefix}.${step}` : step;
      // Only own properties: a step named `__proto__` must make a key, never reach a prototype.
      if (list) {
        const items = (own(target, name) ?? define(target, name, [])) as unknown[];
        if (last) {
          items.push(value);
          return true;
        }
        const key = keys[k++];
        if (!key) throw new Error(`no occurrence for ${prefix} in ${path}`);
        const byPath = this.entries.get(key) ?? new Map<string, Record<string, unknown>>();
        this.entries.set(key, byPath);
        let entry = byPath.get(prefix);
        if (!entry) {
          entry = {};
          items.push(entry);
          byPath.set(prefix, entry);
        }
        target = entry;
      } else if (last) {
        if (hasOwn(target, name)) return false;
        define(target, name, value);
        return true;
      } else {
        target = (own(target, name) ?? define(target, name, {})) as Record<string, unknown>;
      }
    }
    return true;
  }

  /** The value at a path without lists, if set. */
  get(path: string): unknown {
    let target: unknown = this.root;
    for (const step of path.split(".")) {
      target = target === undefined ? undefined : own(target as Record<string, unknown>, step);
    }
    return target;
  }
}

const hasOwn = (target: object, name: string) => Object.prototype.hasOwnProperty.call(target, name);

const own = (target: Record<string, unknown>, name: string): unknown =>
  hasOwn(target, name) ? target[name] : undefined;

function define<T>(target: Record<string, unknown>, name: string, value: T): T {
  Object.defineProperty(target, name, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return value;
}
