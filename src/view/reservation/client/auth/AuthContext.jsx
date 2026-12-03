import {createContext,useCallback,useContext,useMemo} from 'react';
import {setToken,setUnauthorizedHandler} from '../api/client.js';
const AuthContext=createContext(null);
const boot=JSON.parse(document.getElementById('reservation-bootstrap').textContent);
setToken(boot.accessToken||null);
if(boot.accessToken)sessionStorage.setItem('accessToken',boot.accessToken);
setUnauthorizedHandler(()=>location.replace('/dang-nhap?returnTo='+encodeURIComponent(location.pathname)));
export function AuthProvider({children}) {
  const branchName=useCallback(id=>boot.branches.find(branch=>branch.id===id)?.name||boot.account?.branchName||'—',[]);
  const value=useMemo(()=>({account:boot.account,branches:boot.branches,branchName}),[branchName]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export const useAuth=()=>useContext(AuthContext);
