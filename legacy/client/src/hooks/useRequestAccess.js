import { useAuth } from "../contexts/AuthContext";
import { API_URL } from "../api/baseURL";

export function useRequestAccess(path) {
  const { user } = useAuth();
  const permissions = API_URL.getPermissions(path);

  const haveAccess = permissions.some((role) => role === user?.role);
  const message = <p>У вас недостаточно прав доступа</p>;

  return [haveAccess, message];
}
