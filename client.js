window.__ModuleLoader__.load({
  id: "dsh-ade",
  factory(require) {
    const {
      createElement: h,
      cloneElement,
      isValidElement,
      useMemo,
      useState,
      useEffect,
      useSyncExternalStore,
      useRef,
    } = require("react");
    const {
      Button,
      Tooltip,
      IconCopyOutlineRegular,
      IconCheckOutlineRegular,
      useClipboardCopy,
      Menu,
      Switch,
    } = require("@deepseek-ai/dsh-client-ui-primitives/client");
    // Follow the host picker’s Cordis service keys on both DSH generations.
    const {
      inject: modelServices,
    } = require("@deepseek-ai/dsh-client-ui-model-selection/client");
    const remoteServices = modelServices?.includes?.("remote:session")
      ? ["remote:commands", "remote:session"]
      : ["remote.commands", "remote.session"];
    const button = {
      border: 0,
      background: "transparent",
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
      height: 28,
      padding: "0 6px",
      borderRadius: "var(--dsw-radius-sm)",
      fontSize: 13,
      fontFamily: "inherit",
      color: "var(--dsw-alias-label-secondary)",
      whiteSpace: "nowrap",
      cursor: "pointer",
      maxWidth: "min(21vw,190px)",
    };
    function Picker({
      label,
      value,
      items,
      selected,
      choose,
      locked,
      search,
      action,
      title,
    }) {
      const [open, setOpen] = useState(false),
        [q, query] = useState(""),
        [error, fail] = useState(""),
        [busy, wait] = useState(false);
      const ref = useRef(null);
      function close() {
        setOpen(false);
        query("");
      }
      async function run(fn) {
        fail("");
        wait(true);
        try {
          const r = await fn();
          if (r?.ok === false) throw Error(r.error.message);
          if (typeof r === "string") throw Error(r);
          if (r?.reveal) setOpen(true);
        } catch (e) {
          fail(e.message);
        } finally {
          wait(false);
        }
      }
      const rows = search ? items(q) : items;
      return h(
        "span",
        {
          style: { display: "inline-flex", position: "relative", minWidth: 0 },
        },
        h(Menu, {
          open,
          portal: true,
          side: "top",
          align: "end",
          anchorRef: ref,
          maxVisibleRows: 10,
          autoFocus: true,
          selectedId: selected,
          items: rows,
          onClose: close,
          onSelect: (id) => {
            close();
            run(() => choose(id));
          },
          search: search
            ? {
                label: "Search models",
                value: q,
                onChange: query,
                clearLabel: "Clear",
                emptyMessage: "No matching models",
              }
            : undefined,
          anchor: h(
            "button",
            {
              type: "button",
              ref,
              disabled: locked || busy,
              "aria-label": label + " · " + value,
              title: title || label + " · " + value,
              "aria-expanded": open,
              "aria-haspopup": action ? undefined : "menu",
              style: button,
              onMouseEnter: (e) =>
                (e.currentTarget.style.background =
                  "var(--dsw-alias-interactive-bg-hover)"),
              onMouseLeave: (e) =>
                (e.currentTarget.style.background = "transparent"),
              onClick: () =>
                action ? run(action) : open ? close() : setOpen(true),
            },
            h(
              "span",
              { style: { overflow: "hidden", textOverflow: "ellipsis" } },
              busy ? "…" : value,
            ),
          ),
        }),
        error &&
          h(
            "button",
            {
              role: "alert",
              style: {
                ...button,
                position: "absolute",
                bottom: 30,
                right: 0,
                background: "var(--dsw-alias-bg-base,Canvas)",
                maxWidth: 340,
                whiteSpace: "normal",
                height: "auto",
              },
              onClick: () => fail(""),
            },
            error,
          ),
      );
    }
    function stateFor(d) {
      return useSyncExternalStore(
        (fn) => d.store.subscribe(fn),
        () => d.store.getSnapshot(),
      );
    }
    // Match the host route, even when DSH falls back to a global model
    // from a different preset. Legacy sessions only have lastUsed.
    function useRoute({ useProjection }) {
      const preset = useProjection("agentPreset");
      const last = useProjection("modelSelection")?.lastUsed?.provider;
      return preset?.startsWith("ade-")
        ? preset
        : last?.startsWith("ade-")
          ? last
          : null;
    }
    // Lobe Icons, MIT. See LICENSE-icons.
    const glyphs = {
      "ade-codex": [
        "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z",
      ],
      "ade-claude": [
        "M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z",
      ],
      "ade-codebuddy": [
        "M18.777 1.647c.28-.02.536.114.972.51 1.018.926 2.437 2.828 3.318 4.452l.34.631.482.24.11.06v3.638a5.206 5.206 0 00-5.32-1.23c-.491.166-1.021.471-2.08 1.082l-6.09 3.516c-1.057.61-1.586.916-1.975 1.259a5.208 5.208 0 00-1.493 5.572c.165.49.471 1.02 1.082 2.08l.315.543h-3.26c-.685 0-1.34-.135-1.939-.377-.169-.956-.009-1.789.469-2.335.158-.18.164-.189.13-.493a11.846 11.846 0 01-.057-1.711l.02-.444-.667-1.18C2.1 15.622 1.445 14.078 1.192 12.9c-.133-.647-.125-.934.04-1.146.1-.128.427-.261.822-.334.994-.175 3.162-.017 5.575.41l.25.043.551-.487c.915-.81 1.522-1.264 2.641-1.962 1.167-.73 2.484-1.331 3.967-1.807l.476-.152.261-.688c.937-2.471 1.896-4.293 2.58-4.9.235-.21.25-.22.422-.23z",
        "M12.139 18.2a1.203 1.203 0 011.642.44l1.296 2.243a1.204 1.204 0 01-2.083 1.203l-1.296-2.243a1.203 1.203 0 01.44-1.644zM18.629 14.452a1.203 1.203 0 011.642.44l1.295 2.244a1.203 1.203 0 11-2.083 1.203l-1.295-2.243a1.203 1.203 0 01.44-1.644z",
      ],
      "ade-grok": [
        "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815",
      ],
      "ade-pi": [
        "M1 1h16.5v11H12v5.5H6.5V23H1V1zm5.5 5.5V12H12V6.5H6.5z",
        "M17.5 12H23v11h-5.5V12z",
      ],
      "ade-gemini": [
        "M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z",
      ],
      "ade-opencode": ["M16 6H8v12h8V6zm4 16H4V2h16v20z"],
      "ade-copilot": [
        "M19.245 5.364c1.322 1.36 1.877 3.216 2.11 5.817.622 0 1.2.135 1.592.654l.73.964c.21.278.323.61.323.955v2.62c0 .339-.173.669-.453.868C20.239 19.602 16.157 21.5 12 21.5c-4.6 0-9.205-2.583-11.547-4.258-.28-.2-.452-.53-.453-.868v-2.62c0-.345.113-.679.321-.956l.73-.963c.392-.517.974-.654 1.593-.654l.029-.297c.25-2.446.81-4.213 2.082-5.52 2.461-2.54 5.71-2.851 7.146-2.864h.198c1.436.013 4.685.323 7.146 2.864zm-7.244 4.328c-.284 0-.613.016-.962.05-.123.447-.305.85-.57 1.108-1.05 1.023-2.316 1.18-2.994 1.18-.638 0-1.306-.13-1.851-.464-.516.165-1.012.403-1.044.996a65.882 65.882 0 00-.063 2.884l-.002.48c-.002.563-.005 1.126-.013 1.69.002.326.204.63.51.765 2.482 1.102 4.83 1.657 6.99 1.657 2.156 0 4.504-.555 6.985-1.657a.854.854 0 00.51-.766c.03-1.682.006-3.372-.076-5.053-.031-.596-.528-.83-1.046-.996-.546.333-1.212.464-1.85.464-.677 0-1.942-.157-2.993-1.18-.266-.258-.447-.661-.57-1.108-.32-.032-.64-.049-.96-.05zm-2.525 4.013c.539 0 .976.426.976.95v1.753c0 .525-.437.95-.976.95a.964.964 0 01-.976-.95v-1.752c0-.525.437-.951.976-.951zm5 0c.539 0 .976.426.976.95v1.753c0 .525-.437.95-.976.95a.964.964 0 01-.976-.95v-1.752c0-.525.437-.951.976-.951zM7.635 5.087c-1.05.102-1.935.438-2.385.906-.975 1.037-.765 3.668-.21 4.224.405.394 1.17.657 1.995.657h.09c.649-.013 1.785-.176 2.73-1.11.435-.41.705-1.433.675-2.47-.03-.834-.27-1.52-.63-1.813-.39-.336-1.275-.482-2.265-.394zm6.465.394c-.36.292-.6.98-.63 1.813-.03 1.037.24 2.06.675 2.47.968.957 2.136 1.104 2.776 1.11h.044c.825 0 1.59-.263 1.995-.657.555-.556.765-3.187-.21-4.224-.45-.468-1.335-.804-2.385-.906-.99-.088-1.875.058-2.265.394zM12 7.615c-.24 0-.525.015-.84.044.03.16.045.336.06.526l-.001.159a2.94 2.94 0 01-.014.25c.225-.022.425-.027.612-.028h.366c.187 0 .387.006.612.028-.015-.146-.015-.277-.015-.409.015-.19.03-.365.06-.526a9.29 9.29 0 00-.84-.044z",
      ],
    };
    // ACP reports actual occupancy, independent of DSH transcript estimates.
    function AgentContext(props) {
      const provider = useRoute(props);
      const usage = props.useProjection("adeUsage");
      const selection = props.useProjection("modelSelection")?.next;
      const [open, setOpen] = useState(false);
      const ref = useRef(null);
      if (
        !usage ||
        usage.provider !== provider ||
        usage.model !== selection?.model
      )
        return null;
      const pct = Math.min(100, Math.round((100 * usage.used) / usage.size));
      const label = pct + "% of context used";
      const reading =
        usage.used.toLocaleString() +
        " / " +
        usage.size.toLocaleString() +
        " tokens";
      return h(Menu, {
        open,
        portal: true,
        side: "top",
        align: "end",
        anchorRef: ref,
        onClose: () => setOpen(false),
        items: [
          { type: "label", id: "label", text: "Agent context" },
          { id: "usage", label: reading, disabled: true },
        ],
        anchor: h(
          "button",
          {
            ref,
            type: "button",
            "aria-label": label,
            "aria-expanded": open,
            title: reading,
            onClick: () => setOpen(!open),
            style: {
              ...button,
              height: 22,
              fontSize: 12,
              fontVariantNumeric: "tabular-nums",
            },
          },
          h(
            "svg",
            {
              width: 14,
              height: 14,
              viewBox: "0 0 16 16",
              fill: "none",
              stroke: "currentColor",
              strokeWidth: 2,
              "aria-hidden": true,
            },
            h("circle", { cx: 8, cy: 8, r: 6, opacity: 0.18 }),
            h("circle", {
              cx: 8,
              cy: 8,
              r: 6,
              pathLength: 100,
              strokeDasharray: pct + " 100",
              transform: "rotate(-90 8 8)",
            }),
          ),
          pct + "%",
        ),
      });
    }
    function AgentIcon({ id, name }) {
      const words = name
        .trim()
        .split(/[\s_-]+/u)
        .filter(Boolean);
      const initials =
        words.length > 1
          ? words[0][0] + words[1][0]
          : Array.from(name).slice(0, 2).join("");
      const paths = glyphs[id];
      return h(
        "span",
        {
          "data-ade-agent": id,
          "aria-label": name,
          role: "img",
          style: {
            flex: "0 1 16px",
            minWidth: 0,
            overflow: "hidden",
            display: "inline-grid",
            placeItems: "center",
            width: 16,
            height: 16,
            fontSize: 10,
            fontWeight: 600,
            color: "var(--dsw-alias-label-secondary)",
          },
        },
        paths
          ? h(
              "svg",
              {
                viewBox: "0 0 24 24",
                width: 16,
                height: 16,
                fill: "currentColor",
                fillRule: "evenodd",
                "aria-hidden": true,
              },
              ...paths.map((d, key) => h("path", { d, key })),
            )
          : initials.toUpperCase(),
      );
    }
    // DSH exposes the picker and workspace browser as slots, but not their
    // individual menu items. Keep native state, actions, translations and layout.
    function decorate(ctx, name, wrap, id) {
      ctx.slots.inject(name, () => {
        let dispose, stop;
        function attach() {
          const original = ctx.slots
            .entriesOfSlot(name)
            .find((entry) => !id || entry.options.id === id);
          if (
            !original ||
            (typeof original.component !== "function" &&
              original.component?.$$typeof !== Symbol.for("react.memo"))
          )
            return;
          stop?.();
          const { inject, store, locale, component } = original;
          // Keep nested outlets and individual items of multi-entry slots in place.
          if (original.children || id) {
            if (
              !Object.getOwnPropertyDescriptor(original, "component")?.writable
            )
              return;
            const decorated = wrap(component);
            original.component = decorated;
            dispose = () => {
              if (original.component === decorated)
                original.component = component;
            };
            return;
          }
          dispose = ctx.slots.register(
            { name, priority: -10, inject, store, locale },
            wrap(component),
          );
        }
        stop = ctx.slots.subscribe(name, attach);
        attach();
        return () => {
          stop?.();
          dispose?.();
        };
      });
    }
    function modeOf(list, id) {
      const row = list.byId[id]?.projectionValues;
      const live = list.projectionsBySession[id]?.values;
      const preset = live?.agentPreset ?? row?.agentPreset;
      const last = (live?.modelSelection ?? row?.modelSelection)?.lastUsed
        ?.provider;
      return preset?.startsWith("ade-")
        ? preset
        : last?.startsWith("ade-")
          ? last
          : preset;
    }
    // Only merge the two entries in the picker and sidebar. Stored presets,
    // models, permissions and ACP session IDs remain owned by the original CLI.
    function offersBuild(options) {
      return options?.some((o) => o.id === "ade-grok" && !o.broken);
    }
    function filterMode(mode, build) {
      return build && mode === "ade-cursor" ? "ade-grok" : mode;
    }
    function withIcons(Seat) {
      return function NewSession(props) {
        const picker = Seat(props);
        const state = picker?.props?.state;
        if (!state?.options) return picker;
        const offered = offersBuild(state.options)
          ? state.options.filter((o) => o.id !== "ade-cursor")
          : state.options;
        const options = offered.map((option) => {
          if (!option.id.startsWith("ade-")) return option;
          const name = option.name ?? option.id.slice(4);
          return {
            ...option,
            name: h(
              "span",
              {
                style: { display: "inline-flex", alignItems: "center", gap: 6 },
              },
              h(AgentIcon, { id: option.id, name }),
              h("span", null, name),
            ),
          };
        });
        return cloneElement(picker, { state: { ...state, options } });
      };
    }
    function mapChildren(node, visit) {
      if (Array.isArray(node))
        return node.map((child) => mapChildren(child, visit));
      if (!isValidElement(node)) return node;
      const changed = visit(node);
      if (changed) return changed;
      if (!node.props.children || typeof node.type !== "string") return node;
      return cloneElement(node, {
        children: mapChildren(node.props.children, visit),
      });
    }
    const prefix = "dsh-ade:filter:";
    function FilterMenu({ native, options, filter, setFilter, labels }) {
      const menu = native.type(native.props);
      if (!menu?.props.items) return menu;
      const { items, selectedIds = [], onSelect, onClose } = menu.props;
      return cloneElement(menu, {
        items: [
          ...items,
          { type: "separator", id: "ade-filter-separator" },
          { type: "label", id: "ade-filter", text: labels.filter },
          ...[["", labels.all], ...options].map(([id, label]) => ({
            id: prefix + id,
            label,
          })),
        ],
        selectedIds: [...selectedIds, prefix + filter],
        onSelect(id) {
          if (!id.startsWith(prefix)) return onSelect(id);
          setFilter(id.slice(prefix.length));
          onClose();
        },
      });
    }
    function installSidebar(ctx) {
      ctx.effect(() =>
        ctx.locale.register("dsh-ade.sidebar", {
          en: {
            all: "All modes",
            filter: "Agent / mode",
            clear: "Clear filter",
          },
          zh: { all: "全部模式", filter: "智能体 / 模式", clear: "清除筛选" },
        }),
      );
      const tr = ctx.locale.bind("dsh-ade.sidebar");
      const header = () =>
        ctx.slots
          .entriesOfSlot("conversation.session.header.actions")
          .find((e) => e.options.id === "agent-preset");
      const hover = "sidebar.session.row.hover";
      ctx.slots.inject(hover, () =>
        ctx.slots.register(
          {
            name: hover,
            id: "dsh-ade.mode",
            order: 90,
            locale: "settings.agentPreset",
            inject: () => header()?.inject() ?? {},
          },
          (props) => {
            const label = header();
            if (!label || !props.useAgentPresets) return null;
            // Header text normally sits on the page, not the inverted hover card.
            return h(
              "div",
              {
                style: {
                  "--dsw-alias-label-tertiary":
                    "var(--dsw-alias-hovercard-label-secondary)",
                },
              },
              h(label.component, {
                ...props,
                useSessions: (select) =>
                  props.useSessions(
                    (list) => modeOf(list, props.sessionId) ?? select(list),
                  ),
              }),
            );
          },
        ),
      );
      decorate(
        ctx,
        "sidebar.workspaces",
        (Browser) =>
          function Filterable(props) {
            const [selected, setFilter] = useState("");
            const list = props.useSessions((s) => s);
            const roster = header()?.inject?.();
            const store = roster?.hooks?.agentPresets;
            const options = useSyncExternalStore(
              (fn) => store?.subscribe(fn) ?? (() => {}),
              () => store?.getSnapshot().options,
            );
            useEffect(() => {
              if (store?.getSnapshot().status === "idle") roster.load();
            }, [store]);
            const t = ctx.locale.bind("settings.agentPreset");
            const display = ({ id, name }) =>
              name ??
              (["standard", "minimal", "chat", "ptc", "cordis"].includes(id)
                ? t("preset" + id[0].toUpperCase() + id.slice(1) + "Name")
                : id.replace(/^ade-/, ""));
            const labels = {
              all: tr("all"),
              filter: tr("filter"),
              clear: tr("clear"),
            };
            // History can include internal jobs and uninstalled plugins.
            // Use the live roster for membership and order, never for hiding rows.
            const build = offersBuild(options);
            const modes = useMemo(() => {
              const used = new Set(
                list.ids.map((id) => filterMode(modeOf(list, id), build)),
              );
              return options?.filter(({ id }) => used.has(id)) ?? [];
            }, [list, options, build]);
            const active = modes.find(({ id }) => id === selected);
            const filter = active?.id ?? "";
            useEffect(() => {
              if (selected && !active) setFilter("");
            }, [selected, active]);
            const subset = useMemo(() => {
              if (!filter) return list;
              const ids = list.ids.filter(
                (id) => filterMode(modeOf(list, id), build) === filter,
              );
              return {
                ...list,
                ids,
                byId: Object.fromEntries(ids.map((id) => [id, list.byId[id]])),
              };
            }, [filter, list, build]);
            const tree = Browser(props);
            if (
              !tree?.props.children?.some?.(
                (child) =>
                  child?.props?.["data-sidebar-workspace-header"] !== undefined,
              )
            )
              return tree;
            return mapChildren(tree, (node) => {
              const p = node.props;
              if (
                typeof p.onArchivedFilterPick === "function" &&
                typeof node.type === "function"
              ) {
                if (!modes.length) return node;
                return h(FilterMenu, {
                  native: node,
                  options: modes.map((mode) => [mode.id, display(mode)]),
                  filter,
                  setFilter,
                  labels,
                });
              }
              if (p.remote && p.query && p.useSessions) {
                // Keep the host's live query, pagination and completion flags.
                // A previous stream can still be visible during the debounce.
                const useSessions = (select) =>
                  p.useSessions(() => select(subset));
                const q = p.query.trim().toLowerCase();
                if (
                  !q ||
                  p.remote.query !== p.query ||
                  !Array.isArray(p.remote.items)
                )
                  return cloneElement(node, { useSessions });
                const items = [...p.remote.items];
                const seen = new Set(items.map((item) => item.sessionId));
                const names = new Map(
                  (options ?? []).map((mode) => [mode.id, display(mode)]),
                );
                for (const id of subset.ids) {
                  if (seen.has(id)) continue;
                  const mode = modeOf(subset, id);
                  const path = subset.byId[id]?.cwd;
                  const fields = [
                    names.get(mode),
                    names.get(filterMode(mode, build)),
                    path,
                  ];
                  const snippet = fields.find((text) =>
                    text?.toLowerCase().includes(q),
                  );
                  if (snippet) {
                    const start = snippet.toLowerCase().indexOf(q);
                    items.push({
                      sessionId: id,
                      snippet,
                      highlights: [{ start, end: start + q.length }],
                    });
                  }
                }
                return cloneElement(node, {
                  remote: { ...p.remote, items },
                  useSessions,
                });
              }
              if (!filter) return;
              if (
                node.type === "span" &&
                [
                  props.t("section.sessions"),
                  props.t("section.workspaces"),
                ].includes(p.children)
              ) {
                return cloneElement(node, {
                  children: h(
                    "button",
                    {
                      style: {
                        ...button,
                        maxWidth: "100%",
                        color: "inherit",
                        padding: 0,
                      },
                      title: labels.clear,
                      "aria-label": labels.clear,
                      onClick: () => setFilter(""),
                    },
                    h(
                      "span",
                      {
                        style: {
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        },
                      },
                      display(active),
                    ),
                    "×",
                  ),
                });
              }
              if (p.list === list && p.rowState) {
                const workspaces = p.workspaces?.filter((w) =>
                  w.sessionIds.some((id) => subset.byId[id]),
                );
                return cloneElement(node, {
                  list: subset,
                  ...(workspaces ? { workspaces } : {}),
                });
              }
            });
          },
      );
    }

    // DSH bundles file and session suggestions in one source. Preserve its
    // scoring, wire format, path drill-down and insertion behavior.
    function referenceOrder(ctx) {
      ctx.inject(["inputTriggers"], (scope) => {
        let timer,
          restore,
          attempts = 0;
        function attach() {
          const src = scope.inputTriggers.live?.sources?.find?.(
            (s) => s.trigger === "@" && s.name === "reference",
          );
          if (!src) {
            if (++attempts < 40) timer = setTimeout(attach, 125);
            return;
          }
          if (!Object.getOwnPropertyDescriptor(src, "candidates")?.writable)
            return;
          const original = src.candidates;
          async function ordered(session, request) {
            const q = request.query ?? "";
            if (request.quoted || request.drilled || /^(?:\.|~|[/\\])/.test(q))
              return original.call(this, session, request);
            const only = q.startsWith("@");
            const rows = await original.call(
              this,
              session,
              only ? { ...request, query: q.slice(1) } : request,
            );
            const sessions = [],
              files = [];
            for (const row of rows)
              (row.icon === "session" ? sessions : files).push(row);
            if (only) return sessions;
            if (!sessions.length || !files.length) return rows;
            // Keep files close at hand even for bare @ in a large workspace.
            return [...sessions.slice(0, 3), ...files, ...sessions.slice(3)];
          }
          src.candidates = ordered;
          restore = () => {
            if (src.candidates === ordered) src.candidates = original;
          };
        }
        attach();
        scope.effect(() => () => {
          clearTimeout(timer);
          restore?.();
        });
      });
    }
    // ACP already ran these operations. Never turn a display record into a
    // DSH tool-call block, which the host loop would execute a second time.
    function toolRows(Body) {
      return function Activity(props) {
        const text = props.text;
        if (!text?.includes(" · ACP #")) return h(Body, props);
        const calls = new Map(),
          parts = [];
        const prose = (s) => {
          if (s.trim())
            parts.push(
              h(Body, { ...props, key: parts.length, text: s, rawText: s }),
            );
        };
        let at = 0;
        for (const match of text.matchAll(
          /^· \x60([^\n\x60]+)\x60 (pending|in_progress|completed|failed) · ACP #(\d+)(?:\n\x60\x60\x60text\n([^\x60]*)\n\x60\x60\x60)?$/gm,
        )) {
          prose(text.slice(at, match.index));
          at = match.index + match[0].length;
          const [, title, status, id, preview] = match;
          let call = calls.get(id);
          if (!call) {
            call = { previews: [] };
            parts.push(call);
            calls.set(id, call);
          }
          call.title = title;
          call.status = status;
          if (preview) call.previews.push(preview);
        }
        if (!calls.size) return h(Body, props);
        prose(text.slice(at));
        return h(
          "div",
          null,
          parts.map((item, i) => {
            if (!item.previews) return item;
            const details = item.previews.length > 0;
            return h(
              details ? "details" : "div",
              {
                key: i,
                "data-ade-tool": item.status,
                style: { margin: "6px 0", overflowWrap: "anywhere" },
              },
              h(
                details ? "summary" : "div",
                { style: { cursor: details ? "pointer" : undefined } },
                h("span", null, item.title),
                h(
                  "small",
                  {
                    style: {
                      marginLeft: 8,
                      color: "var(--dsw-alias-label-secondary)",
                    },
                  },
                  item.status.replaceAll("_", " "),
                ),
              ),
              details &&
                h(
                  "pre",
                  {
                    style: {
                      whiteSpace: "pre-wrap",
                      fontSize: "0.92em",
                      maxHeight: 240,
                      overflow: "auto",
                    },
                  },
                  item.previews.join("\n"),
                ),
            );
          }),
        );
      };
    }

    function Models(props) {
      const { directory: d, locked } = props;
      const state = stateFor(d),
        active = useRoute(props),
        current = (
          active
            ? active === state.current?.provider
            : !state.current?.provider?.startsWith("ade-")
        )
          ? state.current
          : undefined;
      const group = state.groups.find((g) => g.id === current?.provider);
      const model = group?.models.find((m) => m.id === current.model);

      const links = props.useProjection("adeBindings");
      const blank = props.useProjection("agentPresetSelectable");
      const visible = state.groups.filter((g) =>
        active?.startsWith("ade-") ? g.id === active : !g.id.startsWith("ade-"),
      );
      const disabled = locked || !!state.pending || !props.available;
      const r = model?.reasoning;
      const effort = current?.reasoningEffort ?? r?.defaultEffort ?? "";
      const choices = (r?.efforts ?? []).map((e) => ({
        id: e.id,
        label: e.name,
      }));
      if (!r?.defaultEffort) choices.unshift({ id: "", label: "Default" });
      const key = (p, m) => JSON.stringify([p, m]);
      const groups = (q) =>
        visible.flatMap((g) => {
          const list = g.models.filter((m) =>
            (g.name + " " + g.id + " " + m.name + " " + m.id)
              .toLowerCase()
              .includes(q.trim().toLowerCase()),
          );
          return list.length
            ? [
                ...(visible.length > 1
                  ? [
                      {
                        type: "label",
                        id: g.id,
                        text: g.name,
                      },
                    ]
                  : []),
                ...list.map((m) => ({ id: key(g.id, m.id), label: m.name })),
              ]
            : [];
        });

      return h(
        "div",
        {
          style: {
            display: "flex",
            alignItems: "center",
            minWidth: 0,
            flexWrap: "wrap",
            justifyContent: "flex-end",
          },
        },
        active &&
          !links?.providers?.length &&
          blank !== false &&
          h(Picker, {
            label: "Resume session",
            value: "Resume",
            locked: disabled || links?.busy,
            items: links?.choices ?? [],
            action: async () => {
              await props.resume("");
              return { reveal: true };
            },
            choose: (id) =>
              props.resume(
                id,
                links.choices.find((row) => row.id === id)?.label,
              ),
          }),
        active && !visible.length && h("span", null, "Agent unavailable"),
        visible.length > 0 &&
          h(Picker, {
            label: "Select model",
            value: model?.name ?? current?.model ?? "Model",
            title: group
              ? group.name + " · " + (model?.name ?? current.model)
              : "Choose a model",
            locked: disabled,
            items: groups,
            search: true,
            selected: key(current?.provider, current?.model),
            choose: (id) => {
              const [provider, model] = JSON.parse(id);
              return d.select({ provider, model });
            },
          }),
        r?.efforts?.length > 0 &&
          h(Picker, {
            label: "Effort",
            value: choices.find((c) => c.id === effort)?.label ?? "Default",
            items: choices,
            selected: effort,
            locked: disabled,
            choose: (id) =>
              d.select({
                provider: group.id,
                model: model.id,
                ...(id ? { reasoningEffort: id } : {}),
              }),
          }),
      );
    }
    function replayRows(node, bindings) {
      const live = bindings?.history?.[node.commandId];
      if (live) return live;
      // Older versions stored JSON in the refresh result.
      if (!node.outcome?.text || node.outcome.kind !== "success") return;
      try {
        const rows = JSON.parse(node.outcome.text);
        if (Array.isArray(rows))
          return rows.filter(
            (row) =>
              typeof row?.user === "string" &&
              typeof row.assistant === "string",
          );
      } catch {}
    }
    const canCopy =
      Button &&
      Tooltip &&
      IconCopyOutlineRegular &&
      IconCheckOutlineRegular &&
      useClipboardCopy;
    function ReplayCopy({ node, t }) {
      const { copied, onCopy } = useClipboardCopy(node.data.text);
      const label = t(copied ? "copied" : "copy");
      return h(
        Tooltip,
        { label, side: "bottom" },
        h(Button, {
          size: "sm",
          "aria-label": label,
          onClick: onCopy,
          icon: h(copied ? IconCheckOutlineRegular : IconCopyOutlineRegular, {
            size: 16,
          }),
          style: {
            color: "var(--dsw-alias-label-tertiary)",
            marginLeft: -6,
            padding: 6,
          },
        }),
      );
    }
    // DSH pages its own log by event count. A single linked range can
    // represent hundreds of exchanges, so page its rendered nodes as well.
    const replayPage = 40;
    function HistoryStatus({ node, t }) {
      const [expired, setExpired] = useState(false);
      useEffect(() => {
        if (node.data.issue) return;
        const timer = setTimeout(() => setExpired(true), 16000);
        return () => clearTimeout(timer);
      }, [node.data.issue]);
      return h(
        "div",
        {
          role: "status",
          style: {
            color: "var(--dsw-alias-label-secondary)",
            fontSize: 13,
            padding: "10px 0",
          },
        },
        t(
          node.data.issue ??
            (expired ? "unavailableHistory" : "loadingHistory"),
        ),
      );
    }
    function Earlier({ node, t }) {
      return h(
        "div",
        { style: { textAlign: "center" } },
        h(Button, { size: "sm", onClick: node.data.more }, t("chat.loadOlder")),
      );
    }
    // Render a linked range in place of its refresh marker, at the original
    // position between local turns. Only the view changes. These rows have no
    // durable message IDs or turn boundaries for edit, retry, or fork actions.
    function replayFlow(Flow) {
      function LinkedFlow(props) {
        const bindings = props.useProjection("adeBindings");
        const store = props.useChat((chat) => chat.nodes);
        const [pages, setPages] = useState({});
        const replay = useMemo(() => {
          if (
            !bindings?.providers?.length ||
            !store?.get ||
            !Array.isArray(props.entries)
          )
            return;
          const nodes = new Map(),
            entries = [];
          let link;
          for (const entry of props.entries) {
            const marker = entry.kind === "node" && store.get(entry.key);
            // Discovery creates a completed, zero-step first turn so DSH will
            // list the link. Its elapsed time is unrelated to agent activity.
            if (
              marker?.kind === "turn-process" &&
              marker.data.turn === 1 &&
              marker.location?.turn?.steps?.length === 0 &&
              marker.location.turn.end?.data.reason.kind === "completed"
            ) {
              link = marker;
              continue;
            }
            const command = marker?.kind === "command" && marker.data;
            const rows =
              command?.name === "ade-refresh" &&
              command.commandId !== bindings.lockedAt &&
              replayRows(command, bindings);
            if (!rows?.length) {
              entries.push(entry);
              continue;
            }
            function add(index, kind, data, groupPart) {
              const key = JSON.stringify([
                "dsh-ade",
                entry.key,
                index,
                kind,
                groupPart,
              ]);
              nodes.set(key, {
                key,
                id: key,
                kind,
                data,
                target: "chat",
                visibility: "visible",
                anchorSeq: marker.anchorSeq,
                location: { kind: "session" },
              });
              entries.push({ kind: "node", key, groupPart });
            }
            const count = pages[command.commandId] ?? replayPage;
            const start = Button ? Math.max(0, rows.length - count) : 0;
            if (start)
              add(-1, "ade-earlier", {
                more: () =>
                  setPages((prev) => ({
                    ...prev,
                    [command.commandId]: count + replayPage,
                  })),
              });
            for (let i = start; i < rows.length; i++) {
              const row = rows[i];
              const text = row.user || (row.image ? "[Image]" : "");
              if (text)
                add(i, "user", {
                  kind: "user",
                  source: { kind: "user" },
                  content: [{ type: "text", text }],
                });
              if (typeof row.reasoning === "string" && row.reasoning.trim())
                add(
                  i,
                  "assistant-step",
                  {
                    status: "settled",
                    blocks: [{ kind: "reasoning", text: row.reasoning }],
                  },
                  "reasoning",
                );
              add(
                i,
                "assistant-step",
                {
                  status: "settled",
                  blocks: [{ kind: "text", text: row.assistant }],
                },
                "response",
              );
              if (canCopy) add(i, "ade-copy", { text: row.assistant });
            }
          }
          if (!nodes.size && !link) return;
          if (
            link &&
            (!nodes.size || bindings.issue) &&
            !bindings.lockedAt &&
            !bindings.busy
          ) {
            const key = JSON.stringify(["dsh-ade", link.key, "status"]);
            nodes.set(key, {
              ...link,
              key,
              id: key,
              kind: "ade-history-status",
              location: { kind: "session" },
              data: {
                issue: nodes.size
                  ? "staleHistory"
                  : bindings.issue === "empty"
                    ? "emptyHistory"
                    : bindings.issue
                      ? "unavailableHistory"
                      : undefined,
              },
            });
            entries.unshift({ kind: "node", key });
          }
          // Preserve DSH's hook subscriptions even for view-only keys.
          return {
            entries,
            useChatNode(key, select) {
              const live = props.useChatNode(key, select);
              const node = nodes.get(key);
              return node ? (select ? select(node) : node) : live;
            },
          };
        }, [bindings, store, props.entries, props.useChatNode, pages]);
        return h(Flow, replay ? { ...props, ...replay } : props);
      }
      return function Chat(props) {
        return h(
          props.useProjection && props.useChat && props.useChatNode
            ? LinkedFlow
            : Flow,
          props,
        );
      };
    }
    function Updates({ node, useProjection }) {
      const bindings = useProjection("adeBindings");
      if (bindings?.lockedAt === node.commandId)
        return h(
          "p",
          { role: "status" },
          "This session is open in another client. Close it there, then return here to reload its history.",
        );
      const rows = replayRows(node, bindings);
      return rows ? h(Transcript, { rows }) : null;
    }
    function Transcript({ rows }) {
      return h(
        "section",
        {
          style: {
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            lineHeight: 1.6,
          },
        },
        rows.map(({ user, assistant }, i) =>
          h(
            "div",
            { key: i },
            h(
              "div",
              {
                style: {
                  background: "var(--dsw-alias-interactive-bg-hover)",
                  borderRadius: 14,
                  margin: "16px 0 16px auto",
                  padding: "8px 14px",
                  width: "fit-content",
                  maxWidth: "85%",
                },
              },
              user,
            ),
            h("div", null, assistant),
          ),
        ),
      );
    }
    function useRefresh(id, provider, bindings, refresh) {
      const latest = useRef(refresh);
      const bound = bindings?.providers?.includes(provider);
      const opened = useRef(null);
      latest.current = bindings?.busy ? undefined : refresh;
      useEffect(() => {
        if (!bound) return;
        let timer;
        const schedule = () => {
          clearTimeout(timer);
          if (!document.hidden)
            timer = setTimeout(() => latest.current?.().catch(() => {}), 300);
        };
        const key = JSON.stringify([id, provider]);
        if (!bindings?.busy && opened.current !== key) {
          timer = setTimeout(() => {
            if (latest.current) {
              opened.current = key;
              latest.current().catch(() => {});
            }
          }, 0);
        }
        window.addEventListener("focus", schedule);
        document.addEventListener("visibilitychange", schedule);
        return () => {
          clearTimeout(timer);
          window.removeEventListener("focus", schedule);
          document.removeEventListener("visibilitychange", schedule);
        };
      }, [id, provider, bound, bindings?.busy]);
    }
    function Permissions(props) {
      const { original, useProjection, directory, locked, execute } = props;
      const provider = useRoute(props);
      useRefresh(
        props.adeId,
        provider,
        useProjection("adeBindings"),
        props.refresh,
      );
      const s = stateFor(directory);
      const modes = useProjection("adeModes")?.[provider];
      if (!provider) return h(original, props);
      const current = modes?.selected ?? modes?.current;
      const selected = modes?.items.find((i) => i.id === current);
      return h(Picker, {
        label: "Agent mode",
        title: selected?.description || modes?.name || "Agent mode",
        value:
          selected?.name ?? (modes?.selected ? "Choose mode" : "Agent mode"),
        selected: current,
        locked: locked || !!s.pending,
        items:
          modes?.items.map((i) => ({
            id: i.id,
            label: h("span", { title: i.description }, i.name),
          })) ?? [],
        action: !modes
          ? async () => {
              await execute("");
              return { reveal: true };
            }
          : undefined,
        choose: (id) => {
          const item = modes.items.find((i) => i.id === id);
          if (
            /full.?access|bypass|yolo|dontask|danger/i.test(id) &&
            !window.confirm(
              item.name +
                "\n" +
                item.description +
                "\nUse this mode for this agent in this session?",
            )
          )
            return;
          return execute(id);
        },
      });
    }
    const settingsCopy = {
      en: {
        loadingHistory: "Loading history from the agent…",
        emptyHistory: "The agent returned no completed messages.",
        unavailableHistory:
          "History unavailable. Check the agent and reopen this session.",
        staleHistory:
          "Couldn’t refresh history. Showing the last available messages.",
        agents: "Available agents",
        behavior: "Session settings",
        scope: "History access",
        scopeHint:
          "Choose what agents can read through ADE. All sessions includes DSH and linked agent conversations across projects. Results can be sent to the current model.",
        mentions: "Explicit mentions",
        workspace: "Same directory",
        all: "All sessions",
        enabled: "{count} of {total} enabled",
        hint: "Changes apply to new sessions. Re-enable an agent to continue its existing sessions.",
        none: "No agents found",
        setup:
          "Install an ACP adapter on your PATH, sign in to the agent, then restart DSH. For a custom command, edit ~/.config/dsh-ade/providers.json.",
        restart:
          "Restart DSH after installing an adapter or changing providers.json.",
        discovery: "Discover existing sessions",
        discoveryHint:
          "Link titled conversations from enabled agents across local projects on startup and when session files change. Titles and project paths become visible in DSH.",
        searchLinked: "Search linked conversations",
        searchLinkedHint:
          "Include questions and replies from supported local histories in sidebar search. History access limits what agents can find. Temporary filters store no message text.",
        history: "Share history with branches",
        historyHint:
          "A new branch can inherit earlier messages and answers, including sensitive text.",
        previews: "Save tool previews",
        previewsHint:
          "Tool names and status are always shown. Save short output and diff excerpts for expansion. They may contain sensitive data.",
        unavailable: "Agent settings are unavailable.",
        retry: "Could not save settings. Refresh and try again.",
      },
      zh: {
        loadingHistory: "正在从智能体加载历史会话…",
        emptyHistory: "智能体未返回已完成的消息。",
        unavailableHistory: "历史会话暂时不可用，请检查智能体后重新打开会话。",
        staleHistory: "未能刷新历史记录，当前显示上次加载的消息。",
        agents: "可用智能体",
        behavior: "会话设置",
        scope: "历史检索范围",
        scopeHint:
          "控制智能体通过 ADE 可读取的会话。全部会话包含跨工作目录的 DSH 和关联智能体会话，读取结果可能发送给当前模型。",
        mentions: "仅显式引用",
        workspace: "同一工作目录",
        all: "全部会话",
        enabled: "已启用 {count} / {total}",
        hint: "开关决定新会话可选的智能体。重新启用后，可以继续原有会话。",
        none: "未找到可用的智能体",
        setup:
          "请安装可从 PATH 运行的 ACP 适配器，登录对应智能体后重启 DSH。如需自定义启动命令，请编辑 ~/.config/dsh-ade/providers.json。",
        restart: "安装适配器或修改 providers.json 后，请重启 DSH。",
        discovery: "自动发现已有会话",
        discoveryHint:
          "启动时自动关联已有会话，监听支持的会话目录，并定期补查。标题和项目路径会显示在 DSH 中。",
        searchLinked: "搜索外部会话正文",
        searchLinkedHint:
          "在已关联的本地历史中搜索提问和答复。临时索引不保存正文，智能体仍受历史检索范围限制。",
        history: "向分支共享历史",
        historyHint: "允许新分支继承之前的消息和回答，其中可能包含敏感内容。",
        previews: "保存工具预览",
        previewsHint:
          "始终显示工具名称与状态。开启后可展开查看保存的输出和文件变更片段，可能含敏感信息。",
        unavailable: "暂时无法读取智能体设置。",
        retry: "保存失败，请刷新后重试。",
      },
    };
    function Settings({ view, form, forms, t }) {
      const state = useSyncExternalStore(
        (fn) => form.subscribe(fn),
        () => form.getSnapshot(),
      );
      const [busy, wait] = useState(false),
        [error, fail] = useState("");
      if (view !== "page") return null;
      const value = state.value;
      const schema = forms
        .getSnapshot()
        .view?.namespaces.find((n) => n.ns === "dsh-ade")?.schema;
      const refs = schema?.refs ?? {};
      const fields = refs[refs[schema?.uid]?.dict?.providers]?.dict;
      if (!value) return h("p", null, t("unavailable"));
      async function change(path, value) {
        wait(true);
        fail("");
        try {
          if (
            !(await form.mutate([{ op: "set", path, value }], state.revision))
          )
            throw Error(t("retry"));
        } catch (e) {
          fail(e.message);
        } finally {
          wait(false);
        }
      }
      const row = (label, path, checked, note, control) =>
        h(
          "div",
          {
            key: path.join("."),
            style: {
              display: "flex",
              justifyContent: "space-between",
              gap: 16,
              alignItems: "center",
              padding: "10px 0",
              borderBottom: "1px solid var(--dsw-alias-settings-card-stroke)",
            },
          },
          h(
            "div",
            null,
            h("div", null, label),
            note &&
              h(
                "small",
                { style: { color: "var(--dsw-alias-label-secondary)" } },
                note,
              ),
          ),
          control
            ? h("span", { style: { flexShrink: 0 } }, control)
            : h(Switch, {
                label,
                checked,
                disabled: busy || !state.writable,
                onChange: (v) => change(path, v),
              }),
        );
      const providers = Object.entries(value.providers ?? {});
      const count = providers.filter(([, on]) => on).length;
      const hint = {
        fontSize: 13,
        color: "var(--dsw-alias-label-secondary)",
        margin: "4px 0",
        overflowWrap: "anywhere",
      };
      const title = { fontSize: 15, fontWeight: 600, margin: 0 };
      return h(
        "section",
        { style: { fontSize: 14, lineHeight: 1.5 } },
        h(
          "div",
          {
            style: {
              display: "flex",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: 12,
            },
          },
          h("h3", { style: title }, t("agents")),
          providers.length > 0
            ? h(
                "span",
                { style: hint },
                t("enabled", { count, total: providers.length }),
              )
            : null,
        ),
        providers.length
          ? h("p", { style: hint }, t("hint"))
          : h("p", null, t("none")),
        ...providers.map(([id, on]) =>
          row(
            refs[fields?.[id]]?.meta?.description ?? id,
            ["providers", id],
            on,
          ),
        ),
        h(
          "p",
          { style: { ...hint, marginTop: 10 } },
          t(providers.length ? "restart" : "setup"),
        ),
        h("h3", { style: { ...title, marginTop: 26 } }, t("behavior")),
        row(
          t("discovery"),
          ["autoDiscover"],
          value.autoDiscover,
          t("discoveryHint"),
        ),
        row(
          t("searchLinked"),
          ["searchLinked"],
          value.searchLinked,
          t("searchLinkedHint"),
        ),
        row(
          t("scope"),
          ["historyAccess"],
          null,
          t("scopeHint"),
          h(Picker, {
            label: t("scope"),
            value: t(value.historyAccess ?? "mentions"),
            selected: value.historyAccess ?? "mentions",
            locked: busy || !state.writable,
            items: ["mentions", "workspace", "all"].map((id) => ({
              id,
              label: t(id),
            })),
            choose: (id) => change(["historyAccess"], id),
          }),
        ),
        row(t("history"), ["forkContext"], value.forkContext, t("historyHint")),
        row(
          t("previews"),
          ["showToolDetails"],
          value.showToolDetails,
          t("previewsHint"),
        ),
        error && h("div", { role: "alert" }, error),
      );
    }
    return {
      inject: [
        "slots",
        "locale",
        "sessions",
        "modelDirectories",
        "remote",
        ...remoteServices,
      ],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register("dsh-ade.settings", settingsCopy));
        ctx.inject(["configForms"], (scope) =>
          scope.slots.inject("plugins.bundle.config", () =>
            scope.slots.register(
              {
                name: "plugins.bundle.config",
                key: "dsh-ade",
                locale: "dsh-ade.settings",
                inject: () => ({
                  form: scope.configForms.get("dsh-ade"),
                  forms: scope.configForms.describe(),
                }),
              },
              Settings,
            ),
          ),
        );
        ctx.slots.inject("conversation.chat.commandview", () =>
          ctx.slots.register(
            { name: "conversation.chat.commandview", key: "ade-mode" },
            () => null,
          ),
        );
        ctx.slots.inject("conversation.chat.commandview", () =>
          ctx.slots.register(
            { name: "conversation.chat.commandview", key: "ade-refresh" },
            Updates,
          ),
        );
        ctx.slots.inject("conversation.chat.commandview", () =>
          ctx.slots.register(
            { name: "conversation.chat.commandview", key: "ade-resume" },
            () => null,
          ),
        );
        const dock = "conversation.composer.dock";
        ctx.slots.inject(dock, () =>
          ctx.slots.register(
            { name: dock, id: "dsh-ade.usage", order: 90 },
            AgentContext,
          ),
        );
        decorate(ctx, "conversation.hero.agentPreset", withIcons);
        decorate(ctx, "conversation.chat.flow", replayFlow);
        decorate(ctx, "conversation.input.left", withIcons, "agent-preset");
        installSidebar(ctx);
        referenceOrder(ctx);
        decorate(ctx, "conversation.chat.reasoning.body", toolRows);
        const modeCommand = (id) => async (value) => {
          const r = await ctx.remote.commands.execute(
            id,
            "/ade-mode " + value,
            [],
          );
          if (!r.ok) throw Error(r.error.message);
          const result = r.value?.result;
          if (result?.kind === "error") throw Error(result.text);
        };
        // Keep DSH's audit trail intact. These rows describe its own prompt,
        // which an external preset never forwards to the ACP process.
        const slot = "conversation.chat.node";
        ctx.slots.inject(slot, () =>
          ctx.slots.register(
            {
              name: slot,
              key: "ade-history-status",
              locale: "dsh-ade.settings",
            },
            HistoryStatus,
          ),
        );
        if (Button)
          ctx.slots.inject(slot, () =>
            ctx.slots.register(
              { name: slot, key: "ade-earlier", locale: "chat" },
              Earlier,
            ),
          );
        if (canCopy)
          ctx.slots.inject(slot, () =>
            ctx.slots.register(
              { name: slot, key: "ade-copy", locale: "chat" },
              ReplayCopy,
            ),
          );
        for (const key of ["context", "system-prompt"]) {
          ctx.slots.inject(slot, () => {
            // The chat plugin can register its keyed views after this plugin.
            let dispose;
            let unsubscribe;
            function attach() {
              const original = ctx.slots
                .entriesOfSlot(slot)
                .find((entry) => entry.options.key === key);
              if (!original) return;
              unsubscribe?.();
              dispose = ctx.slots.register(
                { name: slot, key, priority: -10, locale: original.locale },
                (props) => {
                  const preset = props.useProjection("agentPreset");
                  if (
                    preset?.startsWith("ade-") &&
                    (key === "system-prompt" ||
                      [
                        "runtime-context",
                        "time-context",
                        "model-selection",
                        "ptc-mode",
                        "user-approval",
                        "skill-catalog",
                        "agent-instructions",
                      ].includes(props.node.data.source?.kind))
                  )
                    return null;
                  return h(original.component, props);
                },
              );
            }
            unsubscribe = ctx.slots.subscribe(slot, attach);
            attach();
            return () => {
              unsubscribe();
              dispose?.();
            };
          });
        }
        const dir = (id) => ctx.modelDirectories.directoryFor(id);
        const p = "conversation.input.permission",
          m = "conversation.input.model";
        ctx.slots.inject(m, () =>
          ctx.slots.register(
            {
              name: m,
              priority: -10,
              inject: (id) => ({
                directory: dir(id),
                resume: async (token, title) => {
                  if (token) {
                    const r = await ctx.remote.session.prompt(
                      {
                        sessionId: id,
                        requestId: crypto.randomUUID(),
                        mode: "queue",
                        content: [{ type: "text", text: "ade load " + token }],
                      },
                      new AbortController().signal,
                    );
                    if (r.ok && title)
                      await ctx.remote.session.rename({
                        sessionId: id,
                        title: title.slice(0, 120),
                      });
                    return r;
                  }
                  const r = await ctx.remote.commands.execute(
                    id,
                    "/ade-resume",
                    [],
                  );
                  if (!r.ok) throw Error(r.error.message);
                  if (r.value?.result?.kind === "error")
                    throw Error(r.value.result.text);
                },

                available:
                  !ctx.sessions.subagentAddress(id) ||
                  ctx.sessions.subagentAddress(id).mode === "continuable",
              }),
            },
            (props) => h(Models, { ...props, key: props.sessionId }),
          ),
        );
        ctx.slots.inject(p, () => {
          const orig = ctx.slots.entriesOfSlot(p)[0];
          if (!orig) return;
          return ctx.slots.register(
            {
              name: p,
              priority: -10,
              locale: orig.locale,
              inject: (id) => ({
                ...orig.inject(id),
                adeId: id,
                refresh: () =>
                  ctx.remote.commands.execute(id, "/ade-refresh", []),
                directory: dir(id),
                original: orig.component,
                execute: modeCommand(id),
              }),
            },
            Permissions,
          );
        });
      },
    };
  },
});
