import advance from "../../../../gizmos/round-counter/rules/advance.js?raw";

const source = document.querySelector("#source");
const output = document.querySelector("#round");
const button = document.querySelector("#advance");
const error = document.querySelector("#error");
source.value = advance.trim();

button.addEventListener("click", () => {
  if (button.disabled) return;
  button.disabled = true;
  error.textContent = "";
  const previous = Number(output.value);
  const worker = new Worker(new URL("rule-worker.js", import.meta.url), { type: "module" });
  function finish() {
    clearTimeout(deadline);
    worker.terminate();
    button.disabled = false;
  }
  const deadline = setTimeout(() => {
    finish();
    error.textContent = "The rule took too long.";
  }, 3000);
  worker.addEventListener("message", ({ data }) => {
    finish();
    if (!data.ok || !Number.isSafeInteger(data.round) || data.round < 1 || data.round > 9999) {
      error.textContent = data.error || "Return a round from 1 to 9999.";
      return;
    }
    output.value = String(data.round);
    const item = document.createElement("li");
    item.textContent = "Round " + previous + " → " + data.round;
    document.querySelector("#history").prepend(item);
  });
  worker.addEventListener("error", () => {
    finish();
    error.textContent = "Could not start the PsychoScript runner.";
  });
  worker.postMessage({ source: source.value, round: previous });
});
