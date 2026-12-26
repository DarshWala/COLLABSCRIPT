import { Routes, Route } from "react-router";
import DocList from "./pages/DocList";
import EditorPage from "./pages/EditorPage";
import PageNotFound404 from "./pages/PageNotFound404";


function App() {

  
  return (
    <Routes>
      <Route path="/" element={<DocList />} />
      <Route path="/docs/:id" element={<EditorPage />} />
      <Route path="*" element={<PageNotFound404/>} />
    </Routes>
  );
}

export default App;