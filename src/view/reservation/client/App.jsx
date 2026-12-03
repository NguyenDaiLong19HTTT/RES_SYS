import {Route,Routes} from 'react-router-dom';
import BookingPage from './pages/BookingPage.jsx';
import ReservationsPage from './modules/reservation/ReservationsPage.jsx';
import TableSchedulePage from './modules/reservation/TableSchedulePage.jsx';
import NotificationsPage from './modules/reservation/NotificationsPage.jsx';
import {useEffect} from 'react';
function ExistingPage(){useEffect(()=>{location.replace(location.pathname+location.search);},[]);return null;}
export default function App(){return <Routes>
  <Route path="/dat-ban" element={<BookingPage/>}/>
  <Route path="/app/dat-ban" element={<ReservationsPage/>}/>
  <Route path="/app/dat-ban/lich-ban" element={<TableSchedulePage/>}/>
  <Route path="/app/dat-ban/thong-bao" element={<NotificationsPage/>}/>
  <Route path="*" element={<ExistingPage/>}/>
</Routes>;}
