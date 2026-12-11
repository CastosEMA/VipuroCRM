/*external modules*/
import React from "react";
/*utils*/
/*styles*/
import "./App.css";
import { Main } from "./components/Main";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { ErrorPage } from "./pages/error";
import { ProductsPage } from "./pages/products";
import { BookingsPage } from "./pages/bookings";
import { ClientsPage } from "./pages/clients";
import { SalesPage } from "./pages/sales";
import { LoginPage } from "./pages/login";
import { RegisterPage } from "./pages/register";
import { SettingsPage } from "./pages/settings";
import { MessagesPage } from "./pages/messages";
import { AuthProvider } from "./contexts/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";

import { NotificationContainer } from 'react-notifications';
import 'react-notifications/lib/notifications.css';

const router = createBrowserRouter([
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    path: "/register",
    element: <RegisterPage />,
  },
  {
    path: "/",
    element: <ProtectedRoute />,
    errorElement: <ErrorPage />,
    children: [
      {
        path: "/",
        element: <Main />,
        children: [
          {
            path: "/",
            loader: ({ params }) => ({ id: params["*"] }),
            element: <ProductsPage />,
          },
          {
            path: "/messages",
            element: <MessagesPage />,
          },
          {
            path: "/booking/*",
            loader: ({ params }) => ({ id: params["*"] }),
            element: <BookingsPage />,
          },
          {
            path: "/sale/*",
            loader: ({ params }) => ({ id: params["*"] }),
            element: <SalesPage />,
          },
          {
            path: "/client",
            element: <ClientsPage />,
          },
          {
            path: "/settings",
            element: <SettingsPage />,
          },
          {
            path: "/:id",
            loader: ({ params }) => ({ id: params["id"] }),
            element: <ProductsPage />,
          },
        ],
      },
    ],
  },
]);

function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
      <NotificationContainer />
    </AuthProvider>
  );
}

export default App;
