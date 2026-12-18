import { useEffect, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import axios from "axios";
import { NotificationManager } from "react-notifications";
import { isUnauthorizedError } from "../utils";

export function useAxios(url, config, initFetch = false) {
  const { logout } = useAuth();

  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (initFetch) {
      fetch();
    }
  }, []);

  async function fetch(reqData, reqParams) {
    setLoading(true);

    try {
      const reqConfig = {
        url,
        ...config,
      };

      if (reqData) {
        reqConfig.data = reqData;
      }

      if (reqParams) {
        // Support dynamic url override e.g. for PATCH /shops/:id
        if (reqParams.urlOverride) {
          reqConfig.url = reqParams.urlOverride;
          const { urlOverride, ...restParams } = reqParams;
          if (Object.keys(restParams).length > 0) reqConfig.params = restParams;
        } else {
          reqConfig.params = reqParams;
        }
      }

      const { data } = await axios.request(reqConfig);

      setData(data);
      setError(null);
    } catch (err) {
      console.error("App Request Error:", err);

      if (isUnauthorizedError(err)) {
        logout();
      }

      if (err.response) {
        const { response } = err;

        const code = response.status;
        const text = response?.data?.message ?? response.statusText;

        NotificationManager.error(`Ошибка`, `${code} - ${text}`, 12000);
      }

      setError(err);
    } finally {
      setLoading(false);
    }
  }

  return {
    data,
    error,
    loading,
    fetch,
  };
}
