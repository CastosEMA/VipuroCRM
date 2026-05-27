import React, { useEffect } from "react";
import { Form, Input, Button } from "antd";
import { useAxios } from "../../hooks";
import { NotificationManager } from "react-notifications";
import { LoaderSpinner } from "../LoaderSpinner/LoaderSpinner";
import "./Settings.css";

export function Settings() {
  const { data: company, loading, fetch } = useAxios("/company", { method: "get" }, true);
  const { fetch: saveSettings, loading: saving } = useAxios("/company", { method: "patch" });
  
  const [form] = Form.useForm();

  useEffect(() => {
    if (company) {
      form.setFieldsValue({
        name: company.name,
        promToken: company.promToken,
        microtronToken: company.microtronToken,
        novaPoshtaToken: company.novaPoshtaToken,
        telegramBotToken: company.telegramBotToken,
        telegramBotName: company.telegramBotName,
        rozetkaUsername: company.rozetkaUsername,
        rozetkaPassword: company.rozetkaPassword,
      });
    }
  }, [company, form]);

  const onFinish = async (values) => {
    await saveSettings(values);
    NotificationManager.success("Успешно", "Настройки сохранены", 3000);
  };

  if (loading && !company) {
    return <LoaderSpinner height={75} width={75} />;
  }

  return (
    <div className="settings-component">
      <h3>Настройки Компании</h3>
      <Form
        form={form}
        layout="vertical"
        onFinish={onFinish}
        className="settings-form"
        autoComplete="off"
      >
        <Form.Item label="Название Компании" name="name" rules={[{ required: true }]}>
          <Input placeholder="Название" autoComplete="off" />
        </Form.Item>
        
        <Form.Item label="Prom.ua Token" name="promToken">
          <Input.Password placeholder="Введите Prom токен" autoComplete="new-password" />
        </Form.Item>

        <Form.Item label="Nova Poshta Token" name="novaPoshtaToken">
          <Input.Password placeholder="Введите Nova Poshta токен" autoComplete="new-password" />
        </Form.Item>

        <Form.Item label="Rozetka Username" name="rozetkaUsername">
          <Input placeholder="Rozetka логин" autoComplete="off" />
        </Form.Item>

        <Form.Item label="Rozetka Password" name="rozetkaPassword">
          <Input.Password placeholder="Rozetka пароль" autoComplete="new-password" />
        </Form.Item>

        <Form.Item label="Telegram Bot Token" name="telegramBotToken">
          <Input.Password placeholder="Token от BotFather" autoComplete="new-password" />
        </Form.Item>

        <Form.Item label="Telegram Bot Name" name="telegramBotName">
          <Input placeholder="Например: my_crm_bot" autoComplete="off" />
        </Form.Item>

        <Form.Item>
          <Button type="primary" htmlType="submit" loading={saving}>
            Сохранить настройки
          </Button>
        </Form.Item>
      </Form>
    </div>
  );
}
