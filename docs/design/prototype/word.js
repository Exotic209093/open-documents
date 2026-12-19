async function readWord(file) {
  if (
    !file ||
    !file.name.toLowerCase().endsWith(".docx") ||
    file.size > 10485760
  )
    throw Error("Choose a .docx file up to 10 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer()),
    view = new DataView(bytes.buffer),
    u16 = (i) => view.getUint16(i, true),
    u32 = (i) => view.getUint32(i, true),
    decode = (b) => new TextDecoder().decode(b);
  let end = bytes.length - 22;
  while (end >= 0 && u32(end) !== 0x06054b50) end--;
  if (end < 0) throw Error("Invalid Word archive.");
  let pos = u32(end + 16);
  while (pos < end && u32(pos) === 0x02014b50) {
    let name = decode(bytes.slice(pos + 46, pos + 46 + u16(pos + 28)));
    if (name === "word/document.xml") {
      let start = u32(pos + 42),
        offset = start + 30 + u16(start + 26) + u16(start + 28);
      let data = bytes.slice(offset, offset + u32(pos + 20));
      if (u32(pos + 24) > 6000000)
        throw Error("Word text exceeds the import limit.");
      if (u16(pos + 10) === 8) {
        let reader = new Blob([data])
          .stream()
          .pipeThrough(new DecompressionStream("deflate-raw"))
          .getReader();
        let out = new Uint8Array(u32(pos + 24)),
          i = 0;
        for (;;) {
          let { value, done } = await reader.read();
          if (done) break;
          out.set(value, i);
          i += value.length;
        }
        data = out;
      }
      let xml = new DOMParser().parseFromString(
        decode(data),
        "application/xml"
      );
      let paragraphs = [...xml.getElementsByTagNameNS("*", "p")]
        .map((p) =>
          [...p.getElementsByTagNameNS("*", "t")]
            .map((t) => t.textContent)
            .join("")
        )
        .filter(Boolean);
      if (!paragraphs.length) throw Error("No Word paragraphs found.");
      return paragraphs
        .map((p) =>
          section(
            "text",
            "<p>" + esc(p.replace(/«([\w.$]+)»/g, "{{$1}}")) + "</p>"
          )
        )
        .join("\n");
    }
    pos += 46 + u16(pos + 28) + u16(pos + 30) + u16(pos + 32);
  }
  throw Error("Could not read the Word document.");
}

function reviewImport(state, name, present, back, commit, replacing = false) {
  const { html, word, root } = state;
  const keys =
    root === "Opportunity"
      ? Object.keys(fields)
      : ["Name", "Owner.Name", "Description", "$User.Name", "$User.Email"];
  const tags = [
    ...new Set([...html.matchAll(/{{\s*([\w.$]+)\s*}}/g)].map((m) => m[1]))
  ];
  const choices = [["", "Keep unmatched tag"], ...keys];
  present(
    "Review Word import",
    `<strong>${esc(name)}</strong><p class="warn">${icon("alert-triangle")} ${word ? "Edit tags in Word and upload a new file to correct problems." : "Headers, images and table formatting may be lost. Check the layout in Studio."}</p>
 ${replacing ? "<p>This replaces your draft. Published versions stay unchanged.</p>" : ""}<p id="mapping" role="status"></p>${tags.map((tag, i) => `<div class="mapping"><code>{{${esc(tag)}}}</code>${word ? "<small>Read-only in Word</small>" : select("Map " + tag, choices, tag)}<span></span></div>`).join("") || "No merge tags found."}
 <p>${word ? "The source stays read-only." : "Unmatched tags may produce blank values."}</p>`,
    button("back", "chevron-left", "Back") +
      button(
        "import",
        "file-import",
        replacing
          ? "Replace draft"
          : word
            ? "Create Word template"
            : "Import as HTML",
        "primary"
      )
  );
  const controls = $$("select", dialog);
  function update() {
    let mapped = 0;
    $$(".mapping").forEach((row, i) => {
      const match = word ? keys.includes(tags[i]) : !!controls[i].value;
      if (match) mapped++;
      row.lastElementChild.innerHTML = match
        ? '<span class="ok">Mapped</span>'
        : '<span class="warn">Unmatched</span>';
    });
    $("#mapping").textContent =
      mapped +
      " mapped field" +
      (mapped === 1 ? "" : "s") +
      " · " +
      (tags.length - mapped) +
      " unmatched tag" +
      (tags.length - mapped === 1 ? "" : "s");
  }
  controls.forEach((el) => (el.onchange = update));
  update();
  $("[data-do=back]").onclick = back;
  $("[data-do=import]").onclick = () => {
    if (!word)
      state.html = html.replace(/{{\s*([\w.$]+)\s*}}/g, (raw, tag) =>
        controls[tags.indexOf(tag)].value
          ? "{{" + controls[tags.indexOf(tag)].value + "}}"
          : raw
      );
    commit();
  };
}
