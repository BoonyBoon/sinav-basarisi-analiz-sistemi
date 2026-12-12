import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { CourseDetail } from './pages/CourseDetail';
import { ExamWizard } from './pages/ExamWizard';
import { ExamAnalysis } from './pages/ExamAnalysis';
import { TermAnalysis } from './pages/TermAnalysis';
import { AdminPanel } from './pages/AdminPanel';
import { ResetPassword } from './pages/ResetPassword';
import { Reports } from './pages/Reports';
import { AuditLogs } from './pages/AuditLogs';
import { ForceChangePasswordModal } from './components/ForceChangePasswordModal';
import { GuidedTour } from './components/GuidedTour';
import { SdsToastContainer } from './components/SdsToast';

export function App() {
  return (
    <Router>
      <ForceChangePasswordModal />
      <SdsToastContainer />
      <GuidedTour />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/" element={<Dashboard />} />
        <Route path="/course/:id" element={<CourseDetail />} />
        <Route path="/exam-wizard/:courseId/:examType" element={<ExamWizard />} />
        <Route path="/analysis/:examId" element={<ExamAnalysis />} />
        <Route path="/term-analysis/:courseId" element={<TermAnalysis />} />
        <Route path="/admin" element={<AdminPanel />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/logs" element={<AuditLogs />} />
        {/* Tanımlanmayan diğer tüm rotalar ana sayfaya döner */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  );
}

export default App;
