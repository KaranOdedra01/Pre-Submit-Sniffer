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
  onRootReleased?: ShadowRootDiscoveredCallback,
): DomObserverController {
  const observers = new Map<Document | ShadowRoot, MutationObserver | undefined>();

  function release(root: Document | ShadowRoot) {
    observers.get(root)?.disconnect();
    observers.delete(root);
    onRootReleased?.(root);
  }

  function scanSubtreeForOpenShadows(rootNode: Node, visited?: Set<Node>): void {
    const stack: Node[] = [rootNode];

    while (stack.length > 0) {
      const current = stack.pop();
      if (!current || visited?.has(current)) {
        continue;
      }
      visited?.add(current);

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

  function observeRoot(root: Document | ShadowRoot): void {
    if (observers.has(root)) {
      return;
    }
    observers.set(root, undefined);
    onRootDiscovered(root);

    if (typeof MutationObserver === "function") {
      const doc = root instanceof Document ? root : root.ownerDocument;
      const observer = new MutationObserver((mutations) => {
        // Inspect the final tree once per delivery, including after a DOM move.
        const visited = new Set<Node>();
        let removed = false;
        for (const mutation of mutations) {
          if (!removed && observers.size > 1)
            removed = Array.from(mutation.removedNodes).some(node => node.nodeType === 1);
          for (const added of mutation.addedNodes) {
            if (added.nodeType === 1 && added.isConnected && added.getRootNode() === root) {
              scanSubtreeForOpenShadows(added, visited);
            }
          }
        }
        if (removed) {
          for (const tracked of observers.keys()) {
            if (tracked instanceof ShadowRoot &&
                (!tracked.host.isConnected || tracked.ownerDocument !== doc)) release(tracked);
          }
        }
      });
      observer.observe(root, { childList: true, subtree: true });
      observers.set(root, observer);
    }

    scanSubtreeForOpenShadows(root);
  }

  return {
    observeDocument(doc: Document): void {
      observeRoot(doc);
    },
    observeOpenShadowRoot(host: Element): void {
      if (host.isConnected && host.shadowRoot !== null) {
        observeRoot(host.shadowRoot);
      }
    },
    disconnectAll(): void {
      for (const root of observers.keys()) release(root);
    },
  };
}
