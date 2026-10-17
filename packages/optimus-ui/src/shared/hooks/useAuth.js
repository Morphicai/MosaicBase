import { useCallback, useEffect, useState } from "react";
import { login as loginApi } from "../../apis/user";
import storage from "../utils/storage";

export const initUserProfile = () => {
  try {
    return JSON.parse(storage("user")) || {};
  } catch (error) {
    return {};
  }
};

export default function useAuth() {
  const [challengeRequired, setChallengeRequired] = useState(false);
  const [challengeAttempt, setChallengeAttempt] = useState(0);
  const [isLogin, setIsLogin] = useState(storage("access-token"));
  const [accessToken, setAccessToken] = useState(storage("access-token"));
  const [userInfo, setUserInfo] = useState(initUserProfile());
  const [isAutoLoggingIn, setIsAutoLoggingIn] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(!!storage("access-token"));
  const login = useCallback(async (data) => {
    const result = await loginApi(data);
    setChallengeRequired(result.data?.protection?.challengeRequired === true);
    setChallengeAttempt(value => value + 1);
    return result;
  }, []);

  const logout = useCallback(() => {
    storage("access-token", "");
    storage("refresh-token", "");
    storage("user", "");
    setIsAuthenticated(false);
  }, []);

  const onLoginChange = useCallback(() => {
    const token = storage("access-token");
    setIsLogin(token);
    setAccessToken(token);
    setUserInfo(initUserProfile());
    setIsAuthenticated(!!token);
  }, []);

  const autoLoginInDev = useCallback(async () => {
    if (process.env.NODE_ENV === 'development' &&
      process.env.REACT_APP_DEV_AUTO_LOGIN_ENABLED === 'true' && !isLogin) {
      const account = process.env.REACT_APP_DEV_AUTO_LOGIN_ACCOUNT;
      const password = process.env.REACT_APP_DEV_AUTO_LOGIN_PASSWORD;
      if (account && password) {
        setIsAutoLoggingIn(true);
        try { await login({ account, password }); }
        finally { setIsAutoLoggingIn(false); }
      }
    }
  }, [isLogin, login]);

  useEffect(() => {
    void autoLoginInDev();
    window.addEventListener("setItemEvent", onLoginChange);
    return () => window.removeEventListener("setItemEvent", onLoginChange);
  }, [onLoginChange, autoLoginInDev]);

  return {
    userInfo,
    isLogin,
    logout,
    login,
    accessToken,
    challengeRequired,
    challengeAttempt,
    isAutoLoggingIn,
    isAuthenticated,
  };
}
