import { credentialField } from "../shared/field-context";
// Observe one ordinary property read per recent edit. Never copy the value
// into the report or change the prototype shared by other inputs.
export function createReadMonitor() {
  const pending = new Map<
    HTMLInputElement,
    { expires: number; get: () => unknown }
  >();
  function forget(field: HTMLInputElement) {
    const entry = pending.get(field);
    if (!entry) return;
    pending.delete(field);
    const current = Object.getOwnPropertyDescriptor(field, "value");
    if (current?.get === entry.get && current.configurable)
      Reflect.deleteProperty(field, "value");
  }
  function watch(field: HTMLInputElement, expires: number) {
    forget(field);
    if (
      credentialField(field) ||
      pending.size >= 16 ||
      Object.hasOwn(field, "value")
    )
      return;
    const native = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    );
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Reflect.apply preserves the original receiver.
    const getter = native?.get;
    if (!getter || !native.set || !native.configurable) return;
    const get = function (this: HTMLInputElement): unknown {
      const result: unknown = Reflect.apply(getter, this, []);
      try {
        if (this === field && pending.get(field)?.get === get) {
          forget(field);
          if (
            field.isConnected &&
            !credentialField(field) &&
            Date.now() < expires
          )
            queueMicrotask(() => {
              if (field.isConnected && !credentialField(field))
                field.dispatchEvent(new Event("pss:read", { composed: true }));
            });
        }
      } catch {
        /* Page code can change the field during a read. */
      }
      return result;
    };
    try {
      Object.defineProperty(field, "value", {
        ...native,
        get,
        enumerable: false,
      });
      pending.set(field, { expires, get });
    } catch {
      /* Non-extensible inputs keep their original behavior. */
    }
  }
  return {
    watch,
    forget,
    prune(form?: HTMLFormElement) {
      for (const [field, entry] of pending) {
        if (
          form
          ? field.form === form
            : !field.isConnected ||
              credentialField(field) ||
              Date.now() >= entry.expires
        )
          forget(field);
      }
    },
    clear() {
      for (const field of pending.keys()) forget(field);
    },
  };
}
