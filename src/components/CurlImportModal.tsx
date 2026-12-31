import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Terminal, X, Check, AlertCircle } from "lucide-react";
import type { CurlParseResult } from "../types";

interface Props {
  initialText?: string;
  onClose: () => void;
  onApply: (result: CurlParseResult) => void;
}

export function CurlImportModal({ initialText = "", onClose, onApply }: Props) {
  const [raw, setRaw] = useState(initialText);
  const [preview, setPreview] = useState<CurlParseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);

  const handleParse = async () => {
    if (!raw.trim()) {
      setError("请先粘贴 cURL 命令");
      return;
    }
    setParsing(true);
    setError(null);
    try {
      const res = await invoke<CurlParseResult>("parse_curl_command", { raw });
      setPreview(res);
    } catch (e) {
      setPreview(null);
      setError(String(e));
    } finally {
      setParsing(false);
    }
  };

  const handleConfirm = async () => {
    if (preview) {
      onApply(preview);
      onClose();
      return;
    }
    setParsing(true);
    setError(null);
    try {
      const res = await invoke<CurlParseResult>("parse_curl_command", { raw });
      onApply(res);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setParsing(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">
            <Terminal size={17} color="var(--accent)" />
            从 cURL 命令导入
          </h3>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            title="关闭"
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>

        <div className="hint">
          在浏览器开发者工具 Network 面板中右键 m3u8 请求，选择 Copy as cURL (bash)，粘贴到下方即可自动提取 URL 和请求头。
        </div>

        <textarea
          className="mono"
          rows={6}
          placeholder={`curl 'https://cdn.example.com/playlist.m3u8' \\\n  -H 'Referer: https://example.com/' \\\n  -H 'Cookie: session=...'`}
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            setPreview(null);
            setError(null);
          }}
          autoFocus
        />

        {error && (
          <div className="alert error">
            <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}

        {preview && (
          <div className="preview-list">
            <div className="kv-line">
              <span className="kv-key">URL</span>
              <span className="kv-val">{preview.url}</span>
            </div>
            {preview.headers.length === 0 ? (
              <div className="hint">未提取到自定义请求头</div>
            ) : (
              preview.headers.map((h, i) => (
                <div key={`${h.key}-${i}`} className="kv-line">
                  <span className="kv-key">{h.key}</span>
                  <span className="kv-val">{h.value}</span>
                </div>
              ))
            )}
          </div>
        )}

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn" onClick={handleParse} disabled={parsing || !raw.trim()}>
            预览解析
          </button>
          <button
            type="button"
            className="btn-primary-inline"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            onClick={handleConfirm}
            disabled={parsing || !raw.trim()}
          >
            <Check size={14} />
            应用到任务
          </button>
        </div>
      </div>
    </div>
  );
}
