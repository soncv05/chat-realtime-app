// Các store đăng ký hàm reset để xóa sạch dữ liệu khi đăng xuất
const resetters = new Set();

export const registerReset = (fn) => resetters.add(fn);

export const resetAllStores = () => {
  for (const fn of resetters) fn();
};
