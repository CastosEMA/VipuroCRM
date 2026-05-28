import React, { useState, useEffect, useCallback } from "react";
import axios from "axios";
import { NotificationManager } from "react-notifications";
import { useAuth } from "../../contexts/AuthContext";
import { isUnauthorizedError } from "../../utils";
import { API_URL } from "../../api/baseURL";
import "./PromMessages.css";

const STATUS_LABELS = {
  unread: { label: "Непрочитано", color: "#f0a500" },
  read: { label: "Прочитано", color: "#52c41a" },
  deleted: { label: "Видалено", color: "#ff4d4f" },
};

const TAB_MESSAGES = "messages";
const TAB_CHATS = "chats";

export function PromMessages() {
  const { logout } = useAuth();

  const [activeTab, setActiveTab] = useState(TAB_MESSAGES);

  // === MESSAGES state ===
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesFilter, setMessagesFilter] = useState("unread");
  const [selectedMessage, setSelectedMessage] = useState(null);
  const [replyText, setReplyText] = useState("");
  const [replying, setReplying] = useState(false);

  // === CHATS state ===
  const [chatRooms, setChatRooms] = useState([]);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [chatHistory, setChatHistory] = useState([]);
  const [chatHistoryLoading, setChatHistoryLoading] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [sending, setSending] = useState(false);

  const handleError = useCallback((err) => {
    if (isUnauthorizedError(err)) { logout(); return; }
    if (err.response) {
      const code = err.response.status;
      const text = err.response?.data?.message ?? err.response.statusText;
      NotificationManager.error(`${code} - ${text}`, "Помилка", 8000);
    } else {
      NotificationManager.error("Мережева помилка", "Помилка", 8000);
    }
  }, [logout]);

  // ==================== LOAD MESSAGES ====================
  const loadMessages = useCallback(async (status = "unread") => {
    setMessagesLoading(true);
    try {
      const params = {};
      if (status && status !== "all") params.status = status;
      const { data } = await axios.get(API_URL.PROM_MESSAGES.LIST, { params });
      setMessages(data?.messages || []);
    } catch (err) {
      handleError(err);
    } finally {
      setMessagesLoading(false);
    }
  }, [handleError]);

  useEffect(() => {
    if (activeTab === TAB_MESSAGES) loadMessages(messagesFilter);
  }, [activeTab, messagesFilter]);

  const markRead = async (ids) => {
    try {
      await axios.post(API_URL.PROM_MESSAGES.SET_STATUS, { status: "read", ids });
      setMessages((prev) => prev.map((m) => ids.includes(m.id) ? { ...m, status: "read" } : m));
    } catch (err) { handleError(err); }
  };

  const handleSelectMessage = (msg) => {
    setSelectedMessage(msg);
    setReplyText("");
    if (msg.status === "unread") markRead([msg.id]);
  };

  const handleReply = async () => {
    if (!replyText.trim() || !selectedMessage) return;
    setReplying(true);
    try {
      await axios.post(API_URL.PROM_MESSAGES.REPLY, { id: selectedMessage.id, message: replyText });
      NotificationManager.success("Відповідь надіслано!", "Успіх", 4000);
      setReplyText("");
    } catch (err) { handleError(err); } finally { setReplying(false); }
  };

  const handleDeleteMessage = async (id) => {
    try {
      await axios.post(API_URL.PROM_MESSAGES.SET_STATUS, { status: "deleted", ids: [id] });
      setMessages((prev) => prev.filter((m) => m.id !== id));
      if (selectedMessage?.id === id) setSelectedMessage(null);
      NotificationManager.success("Повідомлення видалено", "", 3000);
    } catch (err) { handleError(err); }
  };

  // ==================== LOAD CHAT ROOMS ====================
  const loadChatRooms = useCallback(async () => {
    setChatsLoading(true);
    try {
      const { data } = await axios.get(API_URL.PROM_MESSAGES.CHAT_ROOMS);
      setChatRooms(data?.data?.rooms || []);
    } catch (err) { handleError(err); } finally { setChatsLoading(false); }
  }, [handleError]);

  useEffect(() => {
    if (activeTab === TAB_CHATS) loadChatRooms();
  }, [activeTab]);

  const loadChatHistory = async (room) => {
    setSelectedRoom(room);
    setChatInput("");
    setChatHistoryLoading(true);
    try {
      const { data } = await axios.post(API_URL.PROM_MESSAGES.CHAT_HISTORY, {
        room_ident: room.ident,
        limit: 50,
      });
      const msgs = data?.data?.messages || [];
      setChatHistory(msgs.reverse());
    } catch (err) { handleError(err); } finally { setChatHistoryLoading(false); }
  };

  const handleSendChatMessage = async () => {
    if (!chatInput.trim() || !selectedRoom) return;
    setSending(true);
    try {
      await axios.post(API_URL.PROM_MESSAGES.CHAT_SEND, {
        room_ident: selectedRoom.ident,
        body: chatInput,
      });
      setChatInput("");
      NotificationManager.success("Повідомлення надіслано!", "", 3000);
      await loadChatHistory(selectedRoom);
    } catch (err) { handleError(err); } finally { setSending(false); }
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return "";
    const d = new Date(dateStr);
    return d.toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  };

  // ==================== RENDER ====================
  return (
    <div className="pm-container">
      {/* HEADER */}
      <div className="pm-header">
        <div className="pm-header-left">
          <span className="pm-icon">💬</span>
          <h2 className="pm-title">Повідомлення Prom.ua</h2>
        </div>
        <div className="pm-tabs">
          <button
            className={`pm-tab ${activeTab === TAB_MESSAGES ? "pm-tab--active" : ""}`}
            onClick={() => setActiveTab(TAB_MESSAGES)}
          >
            📩 Запити
          </button>
          <button
            className={`pm-tab ${activeTab === TAB_CHATS ? "pm-tab--active" : ""}`}
            onClick={() => setActiveTab(TAB_CHATS)}
          >
            💬 Чати
          </button>
        </div>
      </div>

      {/* ===== MESSAGES TAB ===== */}
      {activeTab === TAB_MESSAGES && (
        <div className="pm-split">
          {/* LEFT: list */}
          <div className="pm-list-panel">
            <div className="pm-filter-row">
              {["unread", "read", "all"].map((s) => (
                <button
                  key={s}
                  className={`pm-filter-btn ${messagesFilter === s ? "pm-filter-btn--active" : ""}`}
                  onClick={() => setMessagesFilter(s)}
                >
                  {s === "unread" ? "Непрочитані" : s === "read" ? "Прочитані" : "Всі"}
                </button>
              ))}
              <button className="pm-refresh-btn" onClick={() => loadMessages(messagesFilter)} title="Оновити">⟳</button>
            </div>

            {messagesLoading ? (
              <div className="pm-loader">
                <div className="pm-spinner" />
                <span>Завантаження...</span>
              </div>
            ) : messages.length === 0 ? (
              <div className="pm-empty">📭 Повідомлень не знайдено</div>
            ) : (
              <div className="pm-msg-list">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`pm-msg-item ${selectedMessage?.id === msg.id ? "pm-msg-item--selected" : ""} ${msg.status === "unread" ? "pm-msg-item--unread" : ""}`}
                    onClick={() => handleSelectMessage(msg)}
                  >
                    <div className="pm-msg-item-header">
                      <span className="pm-msg-name">{msg.client_full_name || "—"}</span>
                      <span className="pm-msg-date">{formatDate(msg.date_created)}</span>
                    </div>
                    <div className="pm-msg-subject">{msg.subject || "(Без теми)"}</div>
                    <div className="pm-msg-preview">{msg.message?.slice(0, 80)}{msg.message?.length > 80 ? "…" : ""}</div>
                    <div className="pm-msg-item-footer">
                      <span className="pm-status-badge" style={{ background: STATUS_LABELS[msg.status]?.color + "22", color: STATUS_LABELS[msg.status]?.color, border: `1px solid ${STATUS_LABELS[msg.status]?.color}` }}>
                        {STATUS_LABELS[msg.status]?.label}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* RIGHT: detail */}
          <div className="pm-detail-panel">
            {!selectedMessage ? (
              <div className="pm-detail-empty">
                <span>📨</span>
                <p>Оберіть повідомлення зі списку</p>
              </div>
            ) : (
              <div className="pm-detail">
                <div className="pm-detail-head">
                  <div>
                    <div className="pm-detail-name">{selectedMessage.client_full_name}</div>
                    <div className="pm-detail-meta">
                      {selectedMessage.phone && <span>📞 {selectedMessage.phone}</span>}
                      {selectedMessage.product_id && <span>🛒 Товар #{selectedMessage.product_id}</span>}
                      <span>🕐 {formatDate(selectedMessage.date_created)}</span>
                    </div>
                  </div>
                  <button className="pm-delete-btn" onClick={() => handleDeleteMessage(selectedMessage.id)} title="Видалити">🗑</button>
                </div>

                {selectedMessage.subject && (
                  <div className="pm-detail-subject">Тема: {selectedMessage.subject}</div>
                )}

                <div className="pm-detail-body">{selectedMessage.message}</div>

                <div className="pm-reply-block">
                  <div className="pm-reply-label">Відповісти:</div>
                  <textarea
                    className="pm-reply-textarea"
                    placeholder="Ваша відповідь (до 1000 символів)..."
                    value={replyText}
                    maxLength={1000}
                    onChange={(e) => setReplyText(e.target.value)}
                    rows={4}
                  />
                  <div className="pm-reply-footer">
                    <span className="pm-char-count">{replyText.length}/1000</span>
                    <button
                      className="pm-send-btn"
                      onClick={handleReply}
                      disabled={!replyText.trim() || replying}
                    >
                      {replying ? "Відправка…" : "Надіслати ✉️"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===== CHATS TAB ===== */}
      {activeTab === TAB_CHATS && (
        <div className="pm-split">
          {/* LEFT: rooms */}
          <div className="pm-list-panel">
            <div className="pm-filter-row">
              <span className="pm-filter-label">Чат-кімнати</span>
              <button className="pm-refresh-btn" onClick={loadChatRooms} title="Оновити">⟳</button>
            </div>

            {chatsLoading ? (
              <div className="pm-loader">
                <div className="pm-spinner" />
                <span>Завантаження...</span>
              </div>
            ) : chatRooms.length === 0 ? (
              <div className="pm-empty">💬 Чатів не знайдено</div>
            ) : (
              <div className="pm-msg-list">
                {chatRooms.map((room) => (
                  <div
                    key={room.id}
                    className={`pm-msg-item ${selectedRoom?.id === room.id ? "pm-msg-item--selected" : ""}`}
                    onClick={() => loadChatHistory(room)}
                  >
                    <div className="pm-msg-item-header">
                      <span className="pm-msg-name">Покупець #{room.buyer_client_id || "—"}</span>
                      <span className="pm-msg-date">{formatDate(room.date_sent)}</span>
                    </div>
                    <div className="pm-msg-preview pm-room-ident">{room.ident}</div>
                    <div className="pm-msg-item-footer">
                      <span className="pm-status-badge" style={{ background: room.status === "active" ? "#52c41a22" : "#ccc2", color: room.status === "active" ? "#52c41a" : "#888", border: `1px solid ${room.status === "active" ? "#52c41a" : "#ccc"}` }}>
                        {room.status === "active" ? "Активний" : room.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* RIGHT: chat history */}
          <div className="pm-detail-panel pm-chat-panel">
            {!selectedRoom ? (
              <div className="pm-detail-empty">
                <span>💬</span>
                <p>Оберіть чат зі списку</p>
              </div>
            ) : (
              <>
                <div className="pm-chat-header">
                  <span>Покупець #{selectedRoom.buyer_client_id}</span>
                  <span className="pm-room-ident-small">{selectedRoom.ident}</span>
                </div>

                <div className="pm-chat-history">
                  {chatHistoryLoading ? (
                    <div className="pm-loader">
                      <div className="pm-spinner" />
                    </div>
                  ) : chatHistory.length === 0 ? (
                    <div className="pm-empty">Немає повідомлень</div>
                  ) : (
                    chatHistory.map((msg) => (
                      <div key={msg.id} className={`pm-bubble-wrap ${msg.is_sender ? "pm-bubble-wrap--right" : ""}`}>
                        <div className={`pm-bubble ${msg.is_sender ? "pm-bubble--sent" : "pm-bubble--received"}`}>
                          {!msg.is_sender && <div className="pm-bubble-author">{msg.user_name || "Покупець"}</div>}
                          <div className="pm-bubble-text">{msg.body}</div>
                          <div className="pm-bubble-time">{formatDate(msg.date_sent)}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="pm-chat-input-row">
                  <input
                    className="pm-chat-input"
                    placeholder="Написати повідомлення..."
                    value={chatInput}
                    maxLength={2000}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSendChatMessage(); } }}
                  />
                  <button className="pm-send-btn pm-send-btn--chat" onClick={handleSendChatMessage} disabled={!chatInput.trim() || sending}>
                    {sending ? "…" : "➤"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
