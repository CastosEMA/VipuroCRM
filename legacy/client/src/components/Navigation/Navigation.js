import { Link } from "react-router-dom";
import "./Navigation.css";

export function Navigation() {
  return (
    <div className={"navigation"}>
      <div className={"navigation-container"}>
        <h2>VipuroCRM</h2>
        <Link to={`/`}>Продукты</Link>
        <Link to={`/booking`}>Бронирование</Link>
        <Link to={`/sale`}>Продажи</Link>
        <Link to={`/client`}>Клиенты</Link>
        <Link to={`/messages`}>Повідомлення</Link>
        <Link to={`/settings`}>Настройки</Link>
      </div>
      <div className={"navigation-line"} />
    </div>
  );
}
