const successResponse = (data = {}, message = 'Success', code = 200, meta = null) => {
  const response = {
    success: true,
    message,
    code,
    data,
  };

  if (meta) response.meta = meta;

  return response;
};

const errorResponse = (error = {}, code = 500) => {
  const resp = {
    success: false,
    message: error.message || 'Internal Server Error',
    code,
  };
  if (error.errors) resp.errors = error.errors;
  return resp;
};

export { successResponse, errorResponse };