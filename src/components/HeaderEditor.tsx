import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Plus, Trash2, AlertCircle, BookmarkPlus } from "lucide-react";
import type { HeaderEntry, HeaderProfile } from "../types";
import { SegmentedControl } from "./SegmentedControl";

interface Props {
  headers: HeaderEntry[];
  onChangeHeaders: (next: HeaderEntry[]) => void;
  keyHeaders: HeaderEntry[];
  onChangeKeyHeaders: (next: HeaderEntry[]) => void;
  defaultUserAgent: string;
  profiles: HeaderProfile[];
  onApplyProfile: (profile: HeaderProfile) => void;
  onSaveAsPreset: () => void;
}

type Tab = "list" | "raw" | "key";

const PRESETS: { label: string; key: string; placeholder: string }[] = [
  { label: "Referer", key: "Referer", placeholder: "https://example.com/" },
  { label: "Origin", key: "Origin", placeholder: "https://example.com" },
  { label: "Cookie", key: "Cookie", placeholder: "sid=..." },
  { label: "UA", key: "User-Agent", placeholder: "" },
  { label: "Auth", key: "Authorization", placeholder: "Bearer ..." },
];

export function HeaderEditor({
  headers,
  onChangeHeaders,
  keyHeaders,
  onChangeKeyHeaders,
  defaultUserAgent,
  profiles,
  onApplyProfile,
  onSaveAsPreset,
}: Props) {
  const [tab, setTab] = useState<Tab>("list");
  const [rawText, setRawText] = useState("");
  const [rawError, setRawError] = useState<string | null>(null);
  const [rawNotice, setRawNotice] = useState<string | null>(null);

  const activeMainCount = headers.filter((h) => h.enabled && h.key.trim()).length;
  const activeKeyCount = keyHeaders.filter((h) => h.enabled && h.key.trim()).length;

  const updateRow = (
    list: HeaderEntry[],
    setter: (next: HeaderEntry[]) => void,
    idx: number,
    patch: Partial<HeaderEntry>
  ) => {
    const copy = list.slice();
    copy[idx] = { ...copy[idx], ...patch };
    setter(copy);
  };

  const removeRow = (
    list: HeaderEntry[],
    setter: (next: HeaderEntry[]) => void,
    idx: number
  ) => {
    setter(list.filter((_, i) => i !== idx));
  };

  const addPreset = (key: string, placeholder: string) => {
    const value = key === "User-Agent" ? defaultUserAgent : placeholder;
    const existingIdx = headers.findIndex(
      (h) => h.key.trim().toLowerCase() === key.toLowerCase()
    );
    if (existingIdx >= 0) {
      updateRow(headers, onChangeHeaders, existingIdx, { enabled: true });
      return;
    }
    onChangeHeaders([...headers, { key, value, enabled: true }]);
  };

  const handleImportRaw = async (replace: boolean) => {
    setRawError(null);
    setRawNotice(null);
    try {
      const parsed = await invoke<HeaderEntry[]>("parse_headers_text", {
        raw: rawText,
      });
      if (parsed.length === 0) {
        setRawError("未解析到任何有效请求头");
        return;
      }
      if (replace) {
        onChangeHeaders(parsed);
      } else {
        const merged = [...headers];
        for (const entry of parsed) {
          const idx = merged.findIndex(
            (h) => h.key.trim().toLowerCase() === entry.key.toLowerCase()
          );
          if (idx >= 0) merged[idx] = entry;
          else merged.push(entry);
        }
        onChangeHeaders(merged);
      }
      setRawNotice(`已导入 ${parsed.length} 条`);
      setTab("list");
    } catch (e) {
      setRawError(String(e));
    }
  };

  const renderRows = (
    list: HeaderEntry[],
    setter: (next: HeaderEntry[]) => void,
    emptyHint: string
  ) => (
    <div className="header-list">
      {list.length === 0 ? (
        <div className="hint" style={{ padding: "2px 0" }}>
          {emptyHint}
        </div>
      ) : (
        list.map((entry, idx) => (
          <div
            key={idx}
            className={`header-row item-enter ${entry.enabled ? "" : "disabled"}`}
          >
            <input
              type="checkbox"
              checked={entry.enabled}
              onChange={(e) =>
                updateRow(list, setter, idx, { enabled: e.target.checked })
              }
              aria-label="启用请求头"
            />
            <input
              type="text"
              className="mono"
              placeholder="Header-Name"
              value={entry.key}
              onChange={(e) =>
                updateRow(list, setter, idx, { key: e.target.value })
              }
            />
            <input
              type="text"
              className="mono"
              placeholder="Value"
              value={entry.value}
              onChange={(e) =>
                updateRow(list, setter, idx, { value: e.target.value })
              }
            />
            <button
              type="button"
              className="btn btn-icon btn-danger-ghost"
              onClick={() => removeRow(list, setter, idx)}
              title="删除"
              aria-label="删除"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
        <button
          type="button"
          className="btn"
          onClick={() => setter([...list, { key: "", value: "", enabled: true }])}
        >
          <Plus size={13} />
          添加请求头
        </button>
        {list.length > 0 && (
          <button type="button" className="btn btn-ghost" onClick={() => setter([])}>
            清空
          </button>
        )}
      </div>
    </div>
  );

  return (
    <section className="composer-section">
      <div className="section-heading-row">
        <h2 className="section-heading">自定义请求头</h2>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {rawNotice && (
            <span className="inline-notice">{rawNotice}</span>
          )}
          {(activeMainCount > 0 || activeKeyCount > 0) && (
            <button
              type="button"
              className="btn-link"
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
              onClick={onSaveAsPreset}
            >
              <BookmarkPlus size={13} />
              存为预设
            </button>
          )}
        </div>
      </div>

      {profiles.length > 0 && (
        <div className="quick-insert-bar">
          <span className="quick-insert-label">预设:</span>
          {profiles.slice(0, 4).map((p) => (
            <button
              key={p.id}
              type="button"
              className="btn-link"
              onClick={() => onApplyProfile(p)}
              title={`套用预设「${p.name}」`}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      <SegmentedControl<Tab>
        fullWidth
        value={tab}
        onChange={setTab}
        ariaLabel="请求头编辑模式"
        options={[
          { value: "list", label: "列表", count: activeMainCount },
          { value: "raw", label: "文本 / JSON" },
          { value: "key", label: "密钥头", count: activeKeyCount },
        ]}
      />

      {tab === "list" && (
        <div className="view-enter-soft" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="quick-insert-bar">
            <span className="quick-insert-label">快捷添加:</span>
            {PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                className="btn-link"
                onClick={() => addPreset(p.key, p.placeholder)}
                title={`添加 ${p.key}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {renderRows(
            headers,
            onChangeHeaders,
            "暂无自定义请求头，可选择预设或点击上方快捷添加。"
          )}
        </div>
      )}

      {tab === "raw" && (
        <div className="view-enter-soft" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="hint">
            支持每行 <code>Name: Value</code> 文本或 JSON 对象格式，<code>#</code> 开头视为注释。
          </div>
          <textarea
            className="mono"
            placeholder={`Referer: https://example.com/\nCookie: sid=abc123\nX-Auth-Token: secret\n\n或：\n{"Referer": "https://example.com/", "Authorization": "Bearer ..."}`}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setRawError(null);
            }}
          />
          {rawError && (
            <div className="alert error">
              <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{rawError}</span>
            </div>
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn"
              onClick={() => handleImportRaw(false)}
              disabled={!rawText.trim()}
            >
              合并导入
            </button>
            <button
              type="button"
              className="btn-primary-inline"
              onClick={() => handleImportRaw(true)}
              disabled={!rawText.trim()}
            >
              覆盖导入
            </button>
          </div>
        </div>
      )}

      {tab === "key" && (
        <div className="view-enter-soft" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="hint">
            仅在拉取 <code>#EXT-X-KEY</code> 加密密钥时附加或覆盖主请求头，适用于密钥接口单独鉴权的场景。
          </div>
          {renderRows(
            keyHeaders,
            onChangeKeyHeaders,
            "未设置额外密钥请求头，默认复用主请求头。"
          )}
        </div>
      )}
    </section>
  );
}
