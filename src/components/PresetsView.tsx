import { useEffect, useState } from "react";
import { Plus, Trash2, Check, ArrowRight, Terminal, Bookmark } from "lucide-react";
import type { CurlParseResult, HeaderEntry, HeaderProfile } from "../types";
import { createId } from "../store";
import { CurlImportModal } from "./CurlImportModal";

interface Props {
  profiles: HeaderProfile[];
  onSaveProfile: (profile: HeaderProfile) => void;
  onDeleteProfile: (id: string) => void;
  onApplyProfile: (profile: HeaderProfile) => void;
  onNotify: (text: string, tone?: "info" | "success" | "error") => void;
}

export function PresetsView({
  profiles,
  onSaveProfile,
  onDeleteProfile,
  onApplyProfile,
  onNotify,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(
    profiles[0]?.id ?? null
  );
  const [name, setName] = useState("");
  const [headers, setHeaders] = useState<HeaderEntry[]>([]);
  const [keyHeaders, setKeyHeaders] = useState<HeaderEntry[]>([]);
  const [curlOpen, setCurlOpen] = useState(false);

  const selected = profiles.find((p) => p.id === selectedId) ?? null;

  useEffect(() => {
    if (selected) {
      setName(selected.name);
      setHeaders(selected.headers.map((h) => ({ ...h })));
      setKeyHeaders(selected.keyHeaders.map((h) => ({ ...h })));
    } else if (profiles.length > 0) {
      setSelectedId(profiles[0].id);
    } else {
      setName("");
      setHeaders([]);
      setKeyHeaders([]);
    }
  }, [selectedId, selected, profiles]);

  const handleCreate = () => {
    const fresh: HeaderProfile = {
      id: createId("preset"),
      name: `新预设 ${profiles.length + 1}`,
      headers: [{ key: "Referer", value: "", enabled: true }],
      keyHeaders: [],
      updatedAt: Date.now(),
    };
    onSaveProfile(fresh);
    setSelectedId(fresh.id);
    onNotify("已新建请求头预设", "info");
  };

  const handleSave = () => {
    if (!selected) return;
    const trimmed = name.trim() || "未命名预设";
    onSaveProfile({
      ...selected,
      name: trimmed,
      headers: headers.filter((h) => h.key.trim() || h.value.trim()),
      keyHeaders: keyHeaders.filter((h) => h.key.trim() || h.value.trim()),
      updatedAt: Date.now(),
    });
    onNotify(`已保存预设「${trimmed}」`, "success");
  };

  const handleApply = () => {
    if (!selected) return;
    const draft: HeaderProfile = {
      ...selected,
      name: name.trim() || "未命名预设",
      headers: headers.filter((h) => h.key.trim()),
      keyHeaders: keyHeaders.filter((h) => h.key.trim()),
      updatedAt: Date.now(),
    };
    onSaveProfile(draft);
    onApplyProfile(draft);
  };

  const handleCurlApply = (res: CurlParseResult) => {
    setHeaders(res.headers);
    onNotify(`已从 cURL 导入 ${res.headers.length} 条请求头`, "success");
  };

  const renderEditorRows = (
    list: HeaderEntry[],
    setter: (next: HeaderEntry[]) => void,
    placeholder: string
  ) => (
    <div className="header-list">
      {list.length === 0 ? (
        <div className="hint">{placeholder}</div>
      ) : (
        list.map((entry, idx) => (
          <div
            key={idx}
            className={`header-row header-row-wide item-enter ${entry.enabled ? "" : "disabled"}`}
          >
            <input
              type="checkbox"
              checked={entry.enabled}
              onChange={(e) => {
                const next = list.slice();
                next[idx] = { ...next[idx], enabled: e.target.checked };
                setter(next);
              }}
              aria-label="启用请求头"
            />
            <input
              type="text"
              className="mono"
              placeholder="Header-Name"
              value={entry.key}
              onChange={(e) => {
                const next = list.slice();
                next[idx] = { ...next[idx], key: e.target.value };
                setter(next);
              }}
            />
            <input
              type="text"
              className="mono"
              placeholder="Value"
              value={entry.value}
              onChange={(e) => {
                const next = list.slice();
                next[idx] = { ...next[idx], value: e.target.value };
                setter(next);
              }}
            />
            <button
              type="button"
              className="btn btn-icon btn-danger-ghost"
              onClick={() => setter(list.filter((_, i) => i !== idx))}
              aria-label="删除"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))
      )}
      <div>
        <button
          type="button"
          className="btn"
          onClick={() => setter([...list, { key: "", value: "", enabled: true }])}
        >
          <Plus size={13} />
          添加条目
        </button>
      </div>
    </div>
  );

  return (
    <div className="stage-full view-enter">
      <div className="presets-layout">
        <aside className="presets-sidebar">
          <div className="presets-sidebar-head">
            <h2 className="stage-title">请求头预设</h2>
            <button type="button" className="btn btn-sm" onClick={handleCreate}>
              <Plus size={13} />
              新建
            </button>
          </div>

          <div className="presets-list">
            {profiles.length === 0 ? (
              <div className="hint" style={{ padding: "8px 4px" }}>
                暂无预设，点击右上角新建即可复用常用鉴权与防盗链配置。
              </div>
            ) : (
              profiles.map((profile) => {
                const count =
                  profile.headers.filter((h) => h.enabled && h.key.trim()).length +
                  profile.keyHeaders.filter((h) => h.enabled && h.key.trim()).length;
                const isActive = profile.id === selectedId;
                return (
                  <div
                    key={profile.id}
                    className={`preset-item ${isActive ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      className="preset-item-select"
                      onClick={() => setSelectedId(profile.id)}
                    >
                      <span className="preset-item-info">
                        <span className="preset-item-name">{profile.name}</span>
                        <span className="preset-item-meta tabular">{count} 条请求头</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon btn-danger-ghost"
                      aria-label={`删除预设 ${profile.name}`}
                      onClick={() => {
                        onDeleteProfile(profile.id);
                        if (selectedId === profile.id) setSelectedId(null);
                        onNotify(`已删除预设「${profile.name}」`, "info");
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        <div className="presets-editor">
          {!selected ? (
            <div className="empty-state">
              <div className="empty-halo">
                <div className="empty-mark">
                  <Bookmark size={22} strokeWidth={1.75} />
                </div>
              </div>
              <h3 className="empty-title">选择或新建预设</h3>
              <p className="empty-desc">
                将常用的 Referer、Cookie、Authorization 和密钥请求头保存为模板，在新建下载时一键套用。
              </p>
            </div>
          ) : (
            <>
              <div className="presets-editor-scroll">
                <div className="section-heading-row">
                  <h2 className="stage-title">编辑预设</h2>
                  <button
                    type="button"
                    className="btn-link"
                    style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                    onClick={() => setCurlOpen(true)}
                  >
                    <Terminal size={13} />
                    从 cURL 导入
                  </button>
                </div>

                <div className="field">
                  <span className="field-label">预设名称</span>
                  <input
                    type="text"
                    value={name}
                    placeholder="例如：B站防盗链 / 私有课程鉴权"
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                <div className="composer-section">
                  <span className="field-label">主请求头</span>
                  {renderEditorRows(
                    headers,
                    setHeaders,
                    "暂无主请求头，点击下方添加或从 cURL 导入。"
                  )}
                </div>

                <div className="composer-section">
                  <span className="field-label">密钥请求头 (可选，仅用于 #EXT-X-KEY)</span>
                  {renderEditorRows(
                    keyHeaders,
                    setKeyHeaders,
                    "未设置额外密钥请求头，默认复用主请求头。"
                  )}
                </div>
              </div>

              <div className="presets-editor-footer">
                <button type="button" className="btn" onClick={handleSave}>
                  <Check size={14} />
                  保存修改
                </button>
                <button
                  type="button"
                  className="btn-primary-inline"
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8.5px 16px" }}
                  onClick={handleApply}
                >
                  应用到下载任务
                  <ArrowRight size={14} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {curlOpen && (
        <CurlImportModal
          onClose={() => setCurlOpen(false)}
          onApply={handleCurlApply}
        />
      )}
    </div>
  );
}
