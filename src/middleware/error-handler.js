export default function errors(error,_req,res,_next) {
  if(res.headersSent) return _next(error);
  if(error.code==='ER_DUP_ENTRY') error=Object.assign(new Error('Thông tin đã tồn tại'),{status:409});
  if(error.code==='ER_NO_REFERENCED_ROW_2') error=Object.assign(new Error('Dữ liệu tham chiếu không tồn tại'),{status:400});
  if(error.type==='entity.parse.failed') error=Object.assign(new Error('JSON không hợp lệ'),{status:400});
  if(!error.status) console.error('Request failed',error.code || error.message);
  res.status(error.status || 500).json({error:{message:error.status?error.message:'Lỗi hệ thống',...(error.status&&error.details?{details:error.details}:{})}});
}
