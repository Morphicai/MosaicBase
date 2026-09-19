import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import CategoryService from '../../services/CategoryService';
import useAuth from '../hooks/useAuth';
import {
  getSystemInitializationStatus,
  subscribeSystemInitializationStatus,
} from '../utils/systemStatus';

const CategoryContext = createContext();

/**
 * CategoryProvider - 分类数据全局提供者
 */
export const CategoryProvider = ({ children }) => {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const { isAuthenticated } = useAuth();
  // 系统初始化检查结果——不能只看 isAuthenticated（那只是 localStorage
  // 里有没有 token 字符串，不代表这个 token 对应一个已初始化系统里的有效
  // 会话）。见 systemStatus.js 头注释：这两条检查链路本来是各自独立、
  // 互不等待的，导致系统还没被判定为"已初始化"时，本组件已经抢先发出
  // 请求吃到 403。
  const [systemStatus, setSystemStatus] = useState(getSystemInitializationStatus());

  useEffect(() => {
    return subscribeSystemInitializationStatus(setSystemStatus);
  }, []);

  // 只有在"系统初始化检查已完成 且 确认已初始化"时才允许发请求。
  // checked=false（还没检查完）与 initialized=false（确认未初始化）
  // 都必须拦住，不能只判断其中一个
  const canFetch = isAuthenticated && systemStatus.checked && systemStatus.initialized;

  // 获取分类列表
  const fetchCategories = useCallback(async () => {
    if (!canFetch) {
      console.log('用户未认证或系统未完成初始化检查，跳过分类数据获取');
      return;
    }

    setLoading(true);
    try {
      const response = await CategoryService.list({ tree: true });
      
      if (response.success && response.data) {
        // 后端返回的数据在 data.categories 中
        const items = response.data.categories || response.data.items || [];
        setCategories(items);
      } else {
        console.error('获取分类列表失败:', response);
        setCategories([]);
      }
    } catch (error) {
      console.error('获取分类列表异常:', error);
      setCategories([]);
    } finally {
      setLoading(false);
    }
  }, [canFetch]);

  // 监听认证状态/系统初始化状态变化，只在两者都满足后获取分类
  useEffect(() => {
    if (canFetch) {
      fetchCategories();
    } else {
      // 未满足条件时清空分类数据
      setCategories([]);
    }
  }, [canFetch, fetchCategories]);

  const value = {
    categories,
    loading,
    refetch: fetchCategories
  };

  return (
    <CategoryContext.Provider value={value}>
      {children}
    </CategoryContext.Provider>
  );
};

/**
 * useCategories - 使用分类数据的Hook
 */
export const useCategories = () => {
  const context = useContext(CategoryContext);
  if (!context) {
    throw new Error('useCategories must be used within CategoryProvider');
  }
  return context;
};

export default CategoryContext;
