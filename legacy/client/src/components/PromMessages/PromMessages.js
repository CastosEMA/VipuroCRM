import React, { useState, useEffect, useCallback, useRef } from "react";
import axios from "axios";
import { NotificationManager } from "react-notifications";
import { useAuth } from "../../contexts/AuthContext";
import { isUnauthorizedError } from "../../utils";
import { API_URL } from "../../api/baseURL";
import "./PromMessages.css";

export function PromMessages() {
  const { logout } = useAuth();

  // === ROOMS state ===
  const [chatRooms, setChatRooms] = useState([]);
  const [chatsLoading, setChatsLoading] = useState(false);

  // === ACTIVE CHAT state ===
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [chatHistory, setChatHistory] = useState([]);
  const [chatHistoryLoading, setChatHistoryLoading] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [sending, setSending] = useState(false);

  const chatEndRef = useRef(null);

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

  // ==================== LOAD CHAT ROOMS ====================
  const loadChatRooms = useCallback(async () => {
    setChatsLoading(true);
    try {
      const { data } = await axios.get(API_URL.PROM_MESSAGES.CHAT_ROOMS);
      const rooms = data?.data?.rooms || data?.rooms || [];
      setChatRooms(rooms);

      // Background fetch: Prom API /chat/rooms doesn't return buyer names.
      // We must fetch the latest message for each room to extract user_name.
      if (rooms.length > 0) {
        Promise.allSettled(
          rooms.map((r) =>
            axios.get(API_URL.PROM_MESSAGES.CHAT_HISTORY, {
              params: { room_ident: r.ident, limit: 50, shopId: r.shopId },
            })
          )
        ).then((results) => {
          setChatRooms((prevRooms) => {
            const updated = [...prevRooms];
            results.forEach((res, i) => {
              if (res.status === "fulfilled" && res.value.data) {
                const msgs = res.value.data?.data?.messages || res.value.data?.messages || [];
                // API returns oldest first, find first message from buyer
                const buyerMsg = msgs.find((m) => m.is_sender === false);
                const name = buyerMsg?.user_name || msgs[0]?.user_name;
                
                // Find latest actual text message
                const textMsgs = msgs.filter(m => m.body && m.body.trim().length > 0);
                const preview = textMsgs.length > 0 ? textMsgs[textMsgs.length - 1].body : null;

                if (name || preview) {
                  const targetIdent = rooms[i].ident;
                  const idx = updated.findIndex((r) => r.ident === targetIdent);
                  if (idx !== -1) {
                    updated[idx] = { 
                      ...updated[idx], 
                      buyer_name: name || updated[idx].buyer_name,
                      preview_text: preview || updated[idx].preview_text
                    };
                  }
                }
              }
            });
            return updated;
          });
        });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setChatsLoading(false);
    }
  }, [handleError]);

  useEffect(() => {
    loadChatRooms();
  }, []);

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [chatHistory]);

  // ==================== LOAD CHAT HISTORY ====================
  const loadChatHistory = async (room) => {
    setSelectedRoom(room);
    setChatInput("");
    setChatHistoryLoading(true);
    try {
      const { data } = await axios.get(API_URL.PROM_MESSAGES.CHAT_HISTORY, {
        params: { room_ident: room.ident, limit: 100, shopId: room.shopId },
      });
      const msgs = data?.data?.messages || data?.messages || [];
      // Prom API returns messages in chronological order (oldest first).
      console.log("Chat history loaded:", msgs);
      setChatHistory([...msgs]);

      // If we don't have the buyer_name or preview in the room list yet, try to find it here
      const textMsgs = msgs.filter(m => m.body && m.body.trim().length > 0);
      const preview = textMsgs.length > 0 ? textMsgs[textMsgs.length - 1].body : null;
      const buyerMsg = msgs.find((m) => m.is_sender === false);
      const name = buyerMsg?.user_name || msgs[0]?.user_name;

      if (name || preview) {
        setSelectedRoom(prev => ({ ...prev, buyer_name: name || prev.buyer_name }));
        setChatRooms((prevRooms) =>
          prevRooms.map((r) => (r.ident === room.ident ? { 
            ...r, 
            buyer_name: name || r.buyer_name,
            preview_text: preview || r.preview_text
          } : r))
        );
      }
    } catch (err) {
      handleError(err);
    } finally {
      setChatHistoryLoading(false);
    }
  };

  // ==================== SEND MESSAGE ====================
  const handleSend = async () => {
    if (!chatInput.trim() || !selectedRoom) return;
    const text = chatInput.trim();
    setSending(true);
    setChatInput("");
    try {
      await axios.post(API_URL.PROM_MESSAGES.CHAT_SEND, {
        room_ident: selectedRoom.ident,
        body: text,
        shopId: selectedRoom.shopId,
      });
      // Append sent message locally immediately
      setChatHistory((prev) => [
        ...prev,
        {
          id: Date.now(),
          body: text,
          is_sender: true,
          date_sent: new Date().toISOString(),
        },
      ]);
      
      // Update preview in room list
      setChatRooms((prevRooms) =>
        prevRooms.map((r) => (r.ident === selectedRoom.ident ? { ...r, preview_text: text } : r))
      );
    } catch (err) {
      handleError(err);
      setChatInput(text); // restore on error
    } finally {
      setSending(false);
    }
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return "";
    const d = new Date(dateStr);
    return d.toLocaleString("uk-UA", {
      day: "2-digit", month: "2-digit",
      hour: "2-digit", minute: "2-digit",
    });
  };

  const getRoomPreview = (room) => {
    return room.preview_text || "Повідомлень немає";
  };

  // ==================== RENDER ====================
  return (
    <div className="pm-container">
      {/* HEADER */}
      <div className="pm-header">
        <div className="pm-header-left">
          <span className="pm-icon">💬</span>
          <h2 className="pm-title">Чати Prom.ua</h2>
        </div>
        <button className="pm-refresh-btn" onClick={loadChatRooms} title="Оновити список">⟳</button>
      </div>

      <div className="pm-split">
        {/* LEFT: rooms list */}
        <div className="pm-list-panel">
          {chatsLoading ? (
            <div className="pm-loader">
              <div className="pm-spinner" />
              <span>Завантаження чатів...</span>
            </div>
          ) : chatRooms.length === 0 ? (
            <div className="pm-empty-rooms">
              <span>💬</span>
              <p>Чатів не знайдено</p>
              <small>Активні чати з покупцями з'являться тут</small>
            </div>
          ) : (
            <div className="pm-rooms-list">
              {chatRooms.map((room) => (
                <div
                  key={room.id || room.ident}
                  className={`pm-room-item ${selectedRoom?.ident === room.ident ? "pm-room-item--active" : ""}`}
                  onClick={() => loadChatHistory(room)}
                >
                  <div className="pm-room-avatar">
                    {(room.buyer_name || "П")[0].toUpperCase()}
                  </div>
                  <div className="pm-room-info">
                    <div className="pm-room-name">
                      {room.buyer_name || `Покупець #${room.buyer_client_id || "?"}`}
                      {room.shopName && <span className="pm-room-shop-badge">{room.shopName}</span>}
                    </div>
                    <div className="pm-room-preview">{getRoomPreview(room)}</div>
                  </div>
                  <div className="pm-room-meta">
                    <div className="pm-room-time">{formatDate(room.date_sent || room.updated_at)}</div>
                    {room.unread_count > 0 && (
                      <div className="pm-unread-badge">{room.unread_count}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* RIGHT: chat window */}
        <div className="pm-chat-window">
          {!selectedRoom ? (
            <div className="pm-no-chat">
              <span>👈</span>
              <p>Оберіть чат зі списку зліва</p>
            </div>
          ) : (
            <>
              {/* Chat header */}
              <div className="pm-chat-header">
                <div className="pm-chat-header-avatar">
                  {(selectedRoom.buyer_name || "П")[0].toUpperCase()}
                </div>
                <div>
                  <div className="pm-chat-header-name">
                    {selectedRoom.buyer_name || `Покупець #${selectedRoom.buyer_client_id}`}
                  </div>
                  <div className="pm-chat-header-sub">
                    Prom.ua {selectedRoom.shopName ? `(${selectedRoom.shopName})` : ''}
                  </div>
                </div>
              </div>

              {/* Messages */}
              <div className="pm-chat-messages">
                {chatHistoryLoading ? (
                  <div className="pm-loader">
                    <div className="pm-spinner" />
                  </div>
                ) : chatHistory.length === 0 ? (
                  <div className="pm-no-msgs">Немає повідомлень</div>
                ) : (
                  chatHistory.map((msg, i) => {
                    // Skip context messages that have no body and no image
                    if (msg.type === "context" && !msg.body) {
                      if (msg.context_item_id) {
                        // Render as order card
                        return (
                          <div key={msg.id || i} className="pm-order-card">
                            {msg.context_item_image_url && (
                              <img
                                src={msg.context_item_image_url}
                                alt="Товар"
                                className="pm-order-card-img"
                              />
                            )}
                            <div className="pm-order-card-info">
                              <div className="pm-order-card-label">📦 Замовлення #{msg.context_item_id}</div>
                              {msg.context_item_title && (
                                <div className="pm-order-card-title">{msg.context_item_title}</div>
                              )}
                              {msg.context_item_price && (
                                <div className="pm-order-card-price">{msg.context_item_price} ₴</div>
                              )}
                              {msg.context_item_url && (
                                <a href={msg.context_item_url} target="_blank" rel="noopener noreferrer" className="pm-order-card-link">
                                  Перейти до товару
                                </a>
                              )}
                            </div>
                            <div className="pm-bubble-time pm-order-card-time">{formatDate(msg.date_sent || msg.date_created)}</div>
                          </div>
                        );
                      }
                      // context message with no useful data — skip
                      return null;
                    }

                    // Skip messages with no body at all
                    if (!msg.body) return null;

                    return (
                      <div
                        key={msg.id || i}
                        className={`pm-bubble-row ${msg.is_sender ? "pm-bubble-row--right" : ""}`}
                      >
                        {!msg.is_sender && (
                          <div className="pm-bubble-avatar">
                            {(selectedRoom.buyer_name || "П")[0].toUpperCase()}
                          </div>
                        )}
                        <div className={`pm-bubble ${msg.is_sender ? "pm-bubble--mine" : "pm-bubble--theirs"}`}>
                          <div className="pm-bubble-body">{msg.body}</div>
                          <div className="pm-bubble-time">{formatDate(msg.date_sent)}</div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Input */}
              <div className="pm-input-row">
                <textarea
                  className="pm-input-field"
                  placeholder="Напишіть повідомлення... (Enter — надіслати)"
                  value={chatInput}
                  maxLength={2000}
                  rows={2}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                />
                <button
                  className={`pm-send-btn ${sending ? "pm-send-btn--loading" : ""}`}
                  onClick={handleSend}
                  disabled={!chatInput.trim() || sending}
                >
                  {sending ? "…" : "➤"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
