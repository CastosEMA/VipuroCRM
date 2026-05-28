import React, { useEffect } from "react";
import { Table, Tag } from "antd";
import { useAxios } from "../../hooks";
import { LoaderSpinner } from "../LoaderSpinner/LoaderSpinner";
import { API_URL } from "../../api/baseURL";
import "./PromProducts.css";

export function PromProducts() {
  const { data, error, loading, fetch } = useAxios(API_URL.PROM_PRODUCTS.LIST, {
    method: "get",
  }, true);

  const products = data?.products || data || [];

  const columns = [
    {
      title: "ID",
      dataIndex: "id",
      key: "id",
    },
    {
      title: "Название",
      dataIndex: "name",
      key: "name",
    },
    {
      title: "Артикул",
      dataIndex: "sku",
      key: "sku",
    },
    {
      title: "Цена",
      dataIndex: "price",
      key: "price",
      render: (price) => `${price} грн`,
    },
    {
      title: "Наличие",
      dataIndex: "presence",
      key: "presence",
      render: (presence) => (
        <Tag color={presence === "available" ? "success" : "default"}>
          {presence === "available" ? "В наличии" : "Нет в наличии"}
        </Tag>
      ),
    },
    {
      title: "Статус",
      dataIndex: "status",
      key: "status",
      render: (status) => (
        <Tag color="processing">ТОВАР З PROM</Tag>
      ),
    },
  ];

  if (loading) {
    return <LoaderSpinner height={75} width={75} />;
  }

  if (error) {
    return <div className="prom-products-error">Ошибка при загрузке товаров с Prom. Перевірте API ключ в налаштуваннях.</div>;
  }

  return (
    <div className="prom-products-container">
      <h3>Товары напрямую с Prom.ua</h3>
      <Table 
        dataSource={products} 
        columns={columns} 
        rowKey="id" 
        pagination={{ pageSize: 20 }}
      />
    </div>
  );
}
