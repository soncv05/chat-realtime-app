// Kiểm tra req.body/query/params bằng zod; kết quả đã chuẩn hóa nằm ở req.valid
export const validate = (schemas) => (req, res, next) => {
  req.valid = {};
  for (const key of ['params', 'query', 'body']) {
    if (schemas[key]) {
      req.valid[key] = schemas[key].parse(req[key] ?? {});
    }
  }
  next();
};
