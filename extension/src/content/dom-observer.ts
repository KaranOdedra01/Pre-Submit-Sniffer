export type ShadowRootDiscoveredCallback = (root: Document | ShadowRoot) => void;

export interface DomObserverController {
  observeDocument(doc: Document): void;
  observeOpenShadowRoot(host: Element): void;
  disconnectAll(): void;
}

/**
 * Observes Document and accessible open ShadowRoot subtrees for dynamically
 * inserted elements and nested open ShadowRoots without reading field values
 * or inspecting closed Shadow DOM.
 */
export function createDomObserver(
  onRootDiscovered: ShadowRootDiscoveredCallback,
): DomObserverController {
  const observedRoots = new WeakSet<Node>();
  const observers: MutationObserver[] = [];

  function scanSubtreeForOpenShadows(rootNode: Node): void {
    const stack: Node[] = [rootNode];

    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) {
        continue;
      }

      if (current instanceof Element && current.shadowRoot !== null) {
        observeRoot(current.shadowRoot);
      }

      const children = current.childNodes;
      for (let i = children.length - 1; i >= 0; i -= 1) {
        const child = children[i];
        if (child && child.nodeType === 1) {
          stack.push(child);
        }
      }
    }
  }

  function getObserveTarget(
    root: Document | ShadowRoot,
  ): Element | ShadowRoot | null {
    if (root instanceof Document) {
      return root.querySelector(":root");
    }
    return root;
  }

  function observeRoot(root: Document | ShadowRoot): void {
    if (observedRoots.has(root)) {
      return;
    }
    observedRoots.add(root);
    onRootDiscovered(root);

    const observeTarget = getObserveTarget(root);
    if (observeTarget === null) {
      return;
    }

    if (typeof MutationObserver === "function") {
      const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          if (mutation.type !== "childList") {
            continue;
          }
          for (const added of mutation.addedNodes) {
            if (added.nodeType === 1) {
              scanSubtreeForOpenShadows(added);
            }
          }
        }
      });
      observer.observe(observeTarget, { childList: true, subtree: true });
      observers.push(observer);
    }

    scanSubtreeForOpenShadows(observeTarget);
  }

  return {
    observeDocument(doc: Document): void {
      observeRoot(doc);
    },
    observeOpenShadowRoot(host: Element): void {
      if (host.shadowRoot !== null) {
        observeRoot(host.shadowRoot);
      }
    },
    disconnectAll(): void {
      for (const observer of observers) {
        observer.disconnect();
      }
      observers.length = 0;
    },
  };
}
