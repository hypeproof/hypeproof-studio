import { mountAnnotator } from "../src/index.ts";

const root = document.getElementById("root");
const file = document.getElementById("file");
const drop = document.getElementById("drop");
let handle = null;

function open(src) {
  handle?.destroy();
  handle = mountAnnotator(root, {
    imageSrc: src,
    onConfirm: (bundle) => {
      const pre = document.createElement("pre");
      pre.textContent = bundle.prompt;
      root.append(pre);
    },
    onCancel: () => handle?.destroy(),
  });
}

file.addEventListener("change", () => {
  const chosen = file.files?.[0];
  if (chosen) open(URL.createObjectURL(chosen));
});
drop.addEventListener("dragover", (event) => event.preventDefault());
drop.addEventListener("drop", (event) => {
  event.preventDefault();
  const chosen = event.dataTransfer?.files?.[0];
  if (chosen) open(URL.createObjectURL(chosen));
});
