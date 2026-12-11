import { useAuth } from "../../contexts/AuthContext";
import "./CurrentUser.css";

export function CurrentUser() {
  const { user } = useAuth();
  
  if (!user) return null;

  return (
    <div className={"current-user"}>
      <div className={"current-user-info"}>
        <span>
          <b>Имя:</b> {user.name}
        </span>
        <span>
          <b>Роль:</b> {user.role}
        </span>
      </div>
      <div className={"current-user-line"} />
    </div>
  );
}
