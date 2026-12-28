import { button, element, icon } from "./chart-dialog-elements.js";
import { indicatorCaption, type Indicator } from "./chart-indicator-model.js";
import {
  MAX_TEMPLATE_NAME, PRESETS, templateName, type createTemplateLibrary, type IndicatorTemplate, type TemplateActions,
} from "./chart-indicator-templates.js";

function description(items: readonly Indicator[]) {
  return items.map(item => indicatorCaption(item) + (item.hidden ? "（隐藏）" : "")).join("  ·  ") || "无指标";
}

export function showTemplatePanel(panel: HTMLElement, library: ReturnType<typeof createTemplateLibrary>,
  actions: TemplateActions, close: () => void) {
  const items = actions.getIndicators();
  const previous = actions.getPrevious();
  const tools = element("div", "template-tools");
  const contents = element("div", "template-list");
  const notice = element("div", "template-notice");
  notice.setAttribute("role", "status");
  const create = button("保存当前组合", () => edit(), "template-primary");
  create.disabled = !items.length;
  const clear = button("清空指标", () => apply([]));
  clear.disabled = !items.length;
  const undo = button("切回上个组合", () => { actions.restore(); close(); });
  undo.hidden = !previous;
  if (previous) undo.setAttribute("aria-label", "切回上个组合，" + description(previous));
  const hint = element("p", "template-hint", "应用模板将替换当前指标，保留标的、周期和绘图。");
  panel.append(tools, notice, contents, hint);

  function apply(next: readonly Indicator[]) {
    actions.apply(next);
    close();
  }

  function toolbar(message = "") {
    tools.replaceChildren(create, clear, undo);
    notice.textContent = message;
    contents.hidden = false;
    hint.hidden = false;
  }

  function edit(target?: IndicatorTemplate, deleting = false) {
    contents.hidden = true;
    hint.hidden = true;
    const form = element("form", "template-editor");
    const error = element("div", "indicator-error");
    error.setAttribute("role", "alert");
    notice.textContent = "";
    const label = deleting ? "删除模板" : target ? "重命名模板" : "保存当前组合";
    const name = element("input");
    name.type = "text";
    name.maxLength = MAX_TEMPLATE_NAME;
    name.placeholder = "模板名称";
    name.setAttribute("aria-label", "模板名称");
    name.autocomplete = "off";
    name.value = target?.name ?? "";
    const submit = element("button", deleting ? "template-delete" : "template-primary",
      deleting ? "确认删除" : "保存");
    submit.type = "submit";
    const cancel = button("取消", () => {
      toolbar();
      (target ? contents.querySelector<HTMLButtonElement>(".template-apply") : create)?.focus();
    });
    let overwrite: IndicatorTemplate | undefined;
    name.addEventListener("input", () => {
      error.textContent = "";
      overwrite = undefined;
      submit.textContent = "保存";
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (deleting && target) {
        if (!library.remove(target)) { error.textContent = "无法删除，请检查本机存储。"; return; }
      } else {
        const value = templateName(name.value);
        if (!value) { error.textContent = "请输入模板名称。"; name.focus(); return; }
        const duplicate = library.saved.find(t => t.name === value && t !== target);
        if (duplicate && target) {
          error.textContent = "已有同名模板，请换一个名称。";
          name.focus();
          return;
        }
        if (duplicate && duplicate !== overwrite) {
          overwrite = duplicate;
          error.textContent = "已有同名模板，确认后将覆盖原组合。";
          submit.textContent = "确认覆盖";
          submit.focus();
          return;
        }
        if (!library.save(value, target?.items ?? items, target ?? overwrite)) {
          error.textContent = "无法保存，请检查本机存储。";
          return;
        }
      }
      toolbar(deleting ? "已删除模板" : target ? "已更新名称" : "模板已保存至本机");
      list();
      (contents.querySelector<HTMLButtonElement>(".template-apply") ?? create).focus();
    });
    const heading = deleting ? "删除「" + target?.name + "」？" : label;
    form.append(element("strong", "", heading), element("p", "", description(target?.items ?? items)));
    if (!deleting) form.append(name);
    const buttons = element("div");
    buttons.append(cancel, submit);
    form.append(error, buttons);
    tools.replaceChildren(form);
    if (deleting) cancel.focus();
    else { name.focus(); name.select(); }
  }

  function row(template: IndicatorTemplate, custom: boolean) {
    const line = element("div", "template-item");
    const use = button("", () => apply(template.items), "template-apply");
    const summary = description(template.items);
    use.setAttribute("aria-label", "应用 " + template.name + "，" + summary);
    const sample = element("span", "template-sample");
    sample.setAttribute("aria-hidden", "true");
    const colors = template.items.flatMap(item => item.colors);
    for (const [i, path] of ["M2 16L8 9l5 4 9-10", "M2 21l7-6 5 3 8-8"].entries()) {
      const curve = icon(path);
      curve.style.color = colors[i % colors.length];
      sample.append(curve);
    }
    const text = element("span", "template-description");
    text.append(element("strong", "", template.name), element("small", "", summary));
    use.append(sample, text);
    line.append(use);
    if (custom) {
      const rename = button("", () => edit(template), "template-option");
      rename.setAttribute("aria-label", "重命名 " + template.name);
      rename.append(icon("M4 16 17 3l4 4L8 20l-5 1 1-5Zm10-10 4 4"));
      const remove = button("", () => edit(template, true), "template-option");
      remove.setAttribute("aria-label", "删除 " + template.name);
      remove.append(icon("M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"));
      line.append(rename, remove);
    }
    const arrow = icon("m9 6 6 6-6 6");
    arrow.classList.add("template-chevron");
    use.append(arrow);
    return line;
  }

  function list() {
    contents.replaceChildren();
    if (library.saved.length) {
      contents.append(element("h3", "", "我的模板"), ...library.saved.map(t => row(t, true)));
    }
    contents.append(element("h3", "", "内置模板"), ...PRESETS.map(t => row(t, false)));
    contents.scrollTop = 0;
  }
  toolbar();
  list();
  (create.disabled ? contents.querySelector<HTMLButtonElement>(".template-apply") : create)?.focus({ preventScroll: true });
}
