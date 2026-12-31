import { ApiError, type Api, type TaskReply, type TodoTask } from "../api";
import { formatDate } from "./format";
import { KEY_REFUSED } from "./refusals";

/** Titles come from people and from an AI: always shown as text, never as HTML. */
export const taskWords = (t: TodoTask) => `${t.title}${t.due ? `, due ${formatDate(t.due)}` : ""}`;

const DONE: Record<TaskReply["actions"][number]["what"], string> = { added: "Added", done: "Done", "opened again": "Open again", changed: "Changed" };

const TROUBLE: Record<string, string> = {
  no_model: "No AI is connected now, so I cannot work with sentences. You can add and change tasks with the form.",
  secret: "That looks like a password or a key, so no AI got it. Say it without that.",
  quota: "The AI limit for today is used up. You can still add and change tasks with the form.",
  timeout: "The AI took too long.",
  key_rejected: KEY_REFUSED,
  model_error: "The AI did not answer.",
  too_many_steps: "That was too much for one sentence.",
};
/** Only when nothing was done: otherwise "try again" would do the first part twice. */
const AGAIN: Record<string, string> = { timeout: " Try again.", model_error: " Try again in a minute.", too_many_steps: " Try it in smaller parts." };

/** Did this sentence do or show anything? If not, the words stay in the box. */
export const didSomething = (r: TaskReply) => r.actions.length > 0 || r.confirm.length > 0 || (!r.trouble && !!r.tasks?.length);

/**
 * What to show or say after one sentence about the list. What was done comes from the server's own record, never from the AI's
 * words: these are marked as its own, and when it says "I added it" and nothing was added, "Nothing was changed." stands next to it.
 */
export function replyLines(r: TaskReply): string[] {
  const lines = r.actions.map((a) => `${DONE[a.what] ?? "Changed"}: ${taskWords(a.task)}${a.before ? ` (before: ${a.before})` : ""}.`);
  if (r.trouble) {
    const why = TROUBLE[r.trouble] ?? TROUBLE.model_error;
    return didSomething(r) ? [...lines, `${why} Look at your list before you ask for the rest.`] : [why + (AGAIN[r.trouble] ?? "")];
  }
  const said = r.say ? [`The AI says: ${r.say}`] : [];
  if (r.confirm.length || lines.length) return [...lines, ...said];
  if (r.tasks) return [...said, r.tasks.length === 0 ? "There is no such task on your list." : r.tasks.length === 1 ? "1 task:" : `${r.tasks.length} tasks:`];
  return [...said, "Nothing was changed."];
}

/** Why the list itself does not work, when it is not the usual reason. */
export const tasksOff = (e: unknown) => (e instanceof ApiError && e.code === "tasks_not_ready" ? "Tasks are not switched on yet. Please tell an admin." : undefined);

/** Delete these. One that is gone already (another window did it) is fine: what the person wants is true. */
export async function deleteTasks(api: Api, tasks: TodoTask[]): Promise<void> {
  for (const t of tasks)
    await api.ai.deleteTask(t.id).catch((e: unknown) => {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    });
}

/** The voice window changed the list: a Tasks page that is open loads it again. */
export const TASKS_CHANGED = "atlas:tasks";
export const tasksChanged = () => void window.dispatchEvent(new Event(TASKS_CHANGED));

/** Open first: with a date before without, the earliest first. Then the done ones, the newest first. */
export function inOrder(tasks: TodoTask[]): { open: TodoTask[]; done: TodoTask[] } {
  const by = (a: TodoTask, b: TodoTask) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.created_at.localeCompare(b.created_at);
  return { open: tasks.filter((t) => !t.done).sort(by), done: tasks.filter((t) => t.done).sort((a, b) => b.created_at.localeCompare(a.created_at)) };
}
