// The form for a leave request. `post(route, data)` gives {status, body}.
export function makeForm(post, show) {
  let sending = false;

  function check(first, last) {
    if (!first || !last) return "Choose both days.";
    if (last < first) return "The last day is before the first day.";
    return null;
  }

  async function send(first, last) {
    const wrong = check(first, last);
    if (wrong) return show(wrong);
    if (sending) return; // a second press sends nothing
    sending = true;
    try {
      const { status, body } = await post("ask_leave", { first, last });
      show(status === 200 ? "Your request was sent." : body.error);
    } catch {
      show("The server did not answer. Try again.");
    } finally {
      sending = false;
    }
  }

  return { check, send };
}

/** The list of names: text only, a name is never HTML. */
export function renderPeople(list, people) {
  list.replaceChildren(
    ...people.map((p) => {
      const li = document.createElement("li");
      li.textContent = p.name;
      return li;
    }),
  );
}
