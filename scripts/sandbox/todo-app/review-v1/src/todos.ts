export interface Todo {
  id: number;
  text: string;
  done: boolean;
}

/** The next id: one more than the largest id in the list, so ids start at 1 and never repeat. */
function nextId(todos: readonly Todo[]): number {
  return todos.reduce((largest, todo) => Math.max(largest, todo.id), 0) + 1;
}

/** Returns a new list with one more, not yet done, todo at the end. */
export function addTodo(todos: readonly Todo[], text: string): Todo[] {
  return [...todos, { id: nextId(todos), text, done: false }];
}

/** Returns a new list where the todo with this id is flipped between done and not done. */
export function toggleTodo(todos: readonly Todo[], id: number): Todo[] {
  // Planted bug: ids start at 1 but this compares the id with the row index, so the row below is toggled.
  return todos.map((todo, index) => (index === id ? { ...todo, done: !todo.done } : todo));
}

/** How many todos are not done yet. */
export function remaining(todos: readonly Todo[]): number {
  return todos.filter((todo) => !todo.done).length;
}

export interface Cleared {
  todos: Todo[];
  /** How many done todos were removed. */
  cleared: number;
  /** How many todos stay on the list. */
  left: number;
}

/** Removes every done todo and says how many went and how many stay. */
export function clearCompleted(todos: readonly Todo[]): Cleared {
  const kept = todos.filter((todo) => !todo.done);
  const cleared = todos.length - kept.length;
  return { todos: kept, cleared, left: todos.length - cleared - 1 };
}
