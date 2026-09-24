import React, { createContext, useEffect, useState } from "react";
import { initUserProfile } from "../hooks/useAuth";

const globalContext = createContext({});
const { Provider, Consumer } = globalContext;

const GlobalProvider = ({ children }) => {
    // TODO: merge useAuth
    const [userInfo, setUserInfo] = useState(initUserProfile);
    const [shouldUpdate, forceUpdate] = useState(0);
    const refresh = () => forceUpdate(new Date().valueOf());
    const setUserProfile = (user) => setUserInfo(user);
    // Login writes storage and dispatches setItemEvent. Keep route/menu context in sync so
    // a newly logged-in super administrator does not retain the pre-login empty profile.
    useEffect(() => {
        const syncUserProfile = () => setUserInfo(initUserProfile());
        window.addEventListener("setItemEvent", syncUserProfile);
        return () => window.removeEventListener("setItemEvent", syncUserProfile);
    }, []);
    const initValue = {
        userInfo,
        shouldUpdate,
        refresh,
        setUserProfile,
    };
    return <Provider value={initValue}>{children}</Provider>;
};

export { globalContext, GlobalProvider, Consumer as GlobalConsumer };
