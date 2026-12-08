function deepClone(obj) {
  if (typeof structuredClone === "function") {
    try { return structuredClone(obj); } catch {}
  }
  return JSON.parse(JSON.stringify(obj));
}

export class TimelineHistory {
  constructor(maxEntries = 60) {
    this.maxEntries = maxEntries;
    this.undoStack = [];
    this.redoStack = [];
    this.current = null;
  }

  reset(snapshot, label = "Initial edit") {
    this.current = { snapshot: deepClone(snapshot), label };
    this.undoStack = [];
    this.redoStack = [];
  }

  push(snapshot, label = "Timeline edit") {
    const cloned = deepClone(snapshot);
    if (this.current) {
      if (JSON.stringify(this.current.snapshot) === JSON.stringify(cloned)) {
        return false;
      }
      this.undoStack.push(this.current);
      if (this.undoStack.length > this.maxEntries) {
        this.undoStack.shift();
      }
    }
    this.current = { snapshot: cloned, label };
    this.redoStack = [];
    return true;
  }

  undo() {
    if (!this.undoStack.length) return null;
    if (this.current) this.redoStack.push(this.current);
    this.current = this.undoStack.pop();
    return deepClone(this.current);
  }

  redo() {
    if (!this.redoStack.length) return null;
    if (this.current) this.undoStack.push(this.current);
    this.current = this.redoStack.pop();
    return deepClone(this.current);
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
}
