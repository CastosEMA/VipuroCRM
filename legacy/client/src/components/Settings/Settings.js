import React, { useEffect, useState } from "react";
import {
  Form,
  Input,
  Button,
  Card,
  Tag,
  Modal,
  Select,
  Switch,
  Space,
  Divider,
  Tooltip,
  Popconfirm,
  Badge,
} from "antd";
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  ShopOutlined,
  CheckCircleOutlined,
  StopOutlined,
} from "@ant-design/icons";
import axios from "axios";
import { useAxios } from "../../hooks";
import { NotificationManager } from "react-notifications";
import { LoaderSpinner } from "../LoaderSpinner/LoaderSpinner";
import "./Settings.css";

const MARKETPLACE_LABELS = {
  PROM: { label: "Prom.ua", color: "#f97316", icon: "🛒" },
  ROZETKA: { label: "Rozetka", color: "#00b247", icon: "🌹" },
  OLX: { label: "OLX", color: "#002f34", icon: "🔵" },
};

// ─── Shop Modal ──────────────────────────────────────────────────────────────
function ShopModal({ visible, onClose, onSave, initial }) {
  const [form] = Form.useForm();
  const isEdit = !!initial;

  const [marketplaceType, setMarketplaceType] = useState("PROM");

  useEffect(() => {
    if (visible) {
      const type = initial ? initial.marketplace : "PROM";
      setMarketplaceType(type);
      form.setFieldsValue(
        initial
          ? { name: initial.name, marketplace: type, isActive: initial.isActive }
          : { marketplace: type, isActive: true }
      );
    } else {
      form.resetFields();
    }
  }, [visible, initial, form]);

  const handleOk = () => {
    form.validateFields().then((values) => {
      onSave(values);
      form.resetFields();
    });
  };

  const onValuesChange = (changedValues) => {
    if (changedValues.marketplace) {
      setMarketplaceType(changedValues.marketplace);
    }
  };

  const isProm = marketplaceType === "PROM";
  const isRozetka = marketplaceType === "ROZETKA";
  const isOlx = marketplaceType === "OLX";

  return (
    <Modal
      title={isEdit ? "Редагувати магазин" : "Додати магазин"}
      open={visible}
      visible={visible}
      onOk={handleOk}
      onCancel={onClose}
      okText={isEdit ? "Зберегти" : "Додати"}
      cancelText="Скасувати"
      width={480}
      destroyOnClose
    >
      <Form 
        form={form} 
        layout="vertical" 
        style={{ marginTop: 16 }}
        onValuesChange={onValuesChange}
      >
        <Form.Item label="Назва магазину" name="name" rules={[{ required: true, message: "Введіть назву" }]}>
          <Input placeholder='Наприклад: "Prom Головний"' />
        </Form.Item>

        {!isEdit && (
          <Form.Item label="Маркетплейс" name="marketplace" rules={[{ required: true }]}>
            <Select placeholder="Оберіть маркетплейс">
              {Object.entries(MARKETPLACE_LABELS).map(([key, val]) => (
                <Select.Option key={key} value={key}>
                  {val.icon} {val.label}
                </Select.Option>
              ))}
            </Select>
          </Form.Item>
        )}

        {(isProm || isOlx) && (
          <Form.Item label={isProm ? "API Token Prom.ua" : "API Token OLX"} name="token">
            <Input.Password placeholder="Введіть токен" autoComplete="new-password" />
          </Form.Item>
        )}

        {isRozetka && (
          <>
            <Form.Item label="Rozetka Username" name="username">
              <Input placeholder="Логін" autoComplete="off" />
            </Form.Item>
            <Form.Item label="Rozetka Password" name="password">
              <Input.Password placeholder="Пароль" autoComplete="new-password" />
            </Form.Item>
          </>
        )}

        <Form.Item label="Активний" name="isActive" valuePropName="checked">
          <Switch checkedChildren="Увімк." unCheckedChildren="Вимк." />
        </Form.Item>
      </Form>
    </Modal>
  );
}

// ─── Shop Card ────────────────────────────────────────────────────────────────
function ShopCard({ shop, onEdit, onDelete, onToggle }) {
  const meta = MARKETPLACE_LABELS[shop.marketplace] || { label: shop.marketplace, color: "#888", icon: "🏪" };

  return (
    <Card
      className="shop-card"
      size="small"
      actions={[
        <Tooltip title="Редагувати" key="edit">
          <EditOutlined onClick={() => onEdit(shop)} />
        </Tooltip>,
        <Tooltip title={shop.isActive ? "Вимкнути" : "Увімкнути"} key="toggle">
          {shop.isActive ? (
            <StopOutlined onClick={() => onToggle(shop)} style={{ color: "#f97316" }} />
          ) : (
            <CheckCircleOutlined onClick={() => onToggle(shop)} style={{ color: "#00b247" }} />
          )}
        </Tooltip>,
        <Popconfirm
          key="delete"
          title="Видалити магазин?"
          description="Це незворотня дія"
          okText="Так, видалити"
          cancelText="Скасувати"
          okType="danger"
          onConfirm={() => onDelete(shop._id)}
        >
          <Tooltip title="Видалити">
            <DeleteOutlined style={{ color: "#ff4d4f" }} />
          </Tooltip>
        </Popconfirm>,
      ]}
    >
      <div className="shop-card-header">
        <span className="shop-marketplace-icon">{meta.icon}</span>
        <div>
          <div className="shop-name">{shop.name}</div>
          <Tag color={meta.color} style={{ marginTop: 2 }}>{meta.label}</Tag>
        </div>
        <Badge
          status={shop.isActive ? "success" : "default"}
          text={shop.isActive ? "Активний" : "Вимкнений"}
          style={{ marginLeft: "auto" }}
        />
      </div>
    </Card>
  );
}

// ─── Main Settings Component ──────────────────────────────────────────────────
export function Settings() {
  const { data: company, loading, fetch } = useAxios("/company", { method: "get" }, true);
  const { fetch: saveSettings, loading: saving } = useAxios("/company", { method: "patch" });

  // Shops
  const { data: shopsData, loading: shopsLoading, fetch: fetchShops } = useAxios("/shops", { method: "get" }, true);
  const { fetch: createShop } = useAxios("/shops", { method: "post" });

  const shops = shopsData || [];

  const [companyForm] = Form.useForm();
  const [modalVisible, setModalVisible] = useState(false);
  const [editingShop, setEditingShop] = useState(null);

  useEffect(() => {
    if (company) {
      companyForm.setFieldsValue({ name: company.name });
    }
  }, [company, companyForm]);

  const onSaveCompany = async (values) => {
    await saveSettings(values);
    NotificationManager.success("Успішно", "Налаштування збережено", 3000);
  };

  const handleAddShop = () => {
    setEditingShop(null);
    setModalVisible(true);
  };

  const handleEditShop = (shop) => {
    setEditingShop(shop);
    setModalVisible(true);
  };

  const handleModalSave = async (values) => {
    try {
      if (editingShop) {
        await axios.patch(`/shops/${editingShop._id}`, values);
        NotificationManager.success("Магазин оновлено", "", 2500);
      } else {
        await axios.post("/shops", values);
        NotificationManager.success("Магазин додано", "", 2500);
      }
    } catch (e) {
      NotificationManager.error("Помилка", e?.response?.data?.message ?? e.message, 5000);
    }
    setModalVisible(false);
    setEditingShop(null);
    fetchShops();
  };

  const handleDeleteShop = async (shopId) => {
    try {
      await axios.delete(`/shops/${shopId}`);
      NotificationManager.success("Магазин видалено", "", 2500);
    } catch (e) {
      NotificationManager.error("Помилка", e?.response?.data?.message ?? e.message, 5000);
    }
    fetchShops();
  };

  const handleToggleShop = async (shop) => {
    try {
      await axios.patch(`/shops/${shop._id}`, { isActive: !shop.isActive });
    } catch (e) {
      NotificationManager.error("Помилка", e?.response?.data?.message ?? e.message, 5000);
    }
    fetchShops();
  };

  if (loading && !company) return <LoaderSpinner height={75} width={75} />;

  // Group shops by marketplace
  const grouped = shops.reduce((acc, s) => {
    if (!acc[s.marketplace]) acc[s.marketplace] = [];
    acc[s.marketplace].push(s);
    return acc;
  }, {});

  return (
    <div className="settings-component">
      {/* ── Компанія ── */}
      <h3>Налаштування Компанії</h3>
      <Form form={companyForm} layout="vertical" onFinish={onSaveCompany} className="settings-form" autoComplete="off">
        <Form.Item label="Назва компанії" name="name" rules={[{ required: true }]}>
          <Input placeholder="Назва" autoComplete="off" style={{ maxWidth: 400 }} />
        </Form.Item>
        <Form.Item>
          <Button type="primary" htmlType="submit" loading={saving}>Зберегти</Button>
        </Form.Item>
      </Form>

      <Divider />

      {/* ── Магазини ── */}
      <div className="shops-header">
        <h3>Мої Магазини</h3>
        <Button type="primary" icon={<PlusOutlined />} onClick={handleAddShop}>
          Додати магазин
        </Button>
      </div>

      {shopsLoading ? (
        <LoaderSpinner height={50} width={50} />
      ) : shops.length === 0 ? (
        <div className="shops-empty">
          <ShopOutlined style={{ fontSize: 48, color: "#d9d9d9" }} />
          <p>Жодного магазину немає. Додайте перший!</p>
        </div>
      ) : (
        Object.entries(grouped).map(([marketplace, list]) => {
          const meta = MARKETPLACE_LABELS[marketplace] || { label: marketplace, color: "#888", icon: "🏪" };
          return (
            <div key={marketplace} className="marketplace-group">
              <div className="marketplace-group-title">
                <span>{meta.icon}</span>
                <span style={{ color: meta.color, fontWeight: 600 }}>{meta.label}</span>
                <Tag>{list.length} {list.length === 1 ? "магазин" : "магазини"}</Tag>
              </div>
              <Space wrap size={12} style={{ width: "100%" }}>
                {list.map((shop) => (
                  <ShopCard
                    key={shop._id}
                    shop={shop}
                    onEdit={handleEditShop}
                    onDelete={handleDeleteShop}
                    onToggle={handleToggleShop}
                  />
                ))}
              </Space>
            </div>
          );
        })
      )}

      <ShopModal
        visible={modalVisible}
        onClose={() => { setModalVisible(false); setEditingShop(null); }}
        onSave={handleModalSave}
        initial={editingShop}
      />
    </div>
  );
}
