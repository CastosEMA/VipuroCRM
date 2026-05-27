import { useAxios } from "../../../../../hooks";
import React, { useEffect, useState } from "react";
import { Button, Form, Input, Radio } from "antd";
import { strIsNumberRule } from "../../../../../utils/formRules/strIsNumberRule";
import { LoaderSpinner } from "../../../../LoaderSpinner/LoaderSpinner";
import { NotificationManager } from "react-notifications";

export function SetSaleOrderForm({ url, haveAccess, sale, changeSale }) {
  const [form] = Form.useForm();
  const [platform, setPlatform] = useState(sale.platform || "prom");

  const { data, loading, fetch } = useAxios(url, {
    method: "put",
  });

  const onFinish = (values) => {
    fetch({
      productSaleId: sale._id,
      platform: platform,
      promOrderId: platform === "prom" ? Number(values.orderId) : undefined,
      rozetkaOrderId:
        platform === "rozetka" ? Number(values.orderId) : undefined,
    });
  };

  useEffect(() => {
    if (data) {
      changeSale(data);

      NotificationManager.success(`Успех`, "Номер заказа сохранен", 5000);
    }
  }, [data]);

  useEffect(() => {
    const currentPlatform = sale.platform || "prom";
    setPlatform(currentPlatform);
    form.setFieldsValue({
      platform: currentPlatform,
      orderId:
        currentPlatform === "rozetka" ? sale.rozetkaOrderId : sale.promOrderId,
    });
  }, [sale.promOrderId, sale.rozetkaOrderId, sale.platform]);

  if (loading) {
    return <LoaderSpinner />;
  }

  return (
    <Form
      name="set-sale-order"
      labelCol={{ span: 5 }}
      wrapperCol={{ span: 10 }}
      form={form}
      onFinish={onFinish}
    >
      <Form.Item label="Платформа" name="platform">
        <Radio.Group
          onChange={(e) => setPlatform(e.target.value)}
          value={platform}
        >
          <Radio value="prom">Prom.ua</Radio>
          <Radio value="rozetka">Rozetka</Radio>
        </Radio.Group>
      </Form.Item>

      <Form.Item
        label="Номер заказа"
        name="orderId"
        rules={[
          {
            required: true,
            message: "Поле обязательное",
          },
          strIsNumberRule,
        ]}
      >
        <Input
          placeholder={`Введите номер заказа для ${
            platform === "prom" ? "Prom.ua" : "Rozetka"
          }`}
        />
      </Form.Item>

      <Form.Item
        wrapperCol={{
          span: 12,
          offset: 2,
        }}
      >
        <Button type="primary" htmlType="submit" disabled={!haveAccess}>
          Сохранить
        </Button>
      </Form.Item>
    </Form>
  );
}
