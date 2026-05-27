import React, { useState } from 'react';
import { Form, Input, Button } from 'antd';
import { UserOutlined, LockOutlined, BankOutlined } from '@ant-design/icons';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

export function RegisterPage() {
  const [loading, setLoading] = useState(false);
  const { register } = useAuth();
  const navigate = useNavigate();

  const onFinish = async (values) => {
    setLoading(true);
    const success = await register(values.companyName, values.ownerName, values.email, values.password);
    setLoading(false);
    if (success) {
      navigate('/', { replace: true });
    }
  };

  return (
    <div className="auth-layout">
      <div className="auth-card glass-panel">
        <div className="auth-logo">
          <h1>VipuroCRM</h1>
          <p>Create a new workspace for your business.</p>
        </div>

        <Form
          name="register"
          onFinish={onFinish}
          layout="vertical"
          size="large"
          requiredMark={false}
        >
          <Form.Item
            name="companyName"
            rules={[{ required: true, message: 'Please input your company name!' }]}
          >
            <Input
              className="premium-input"
              prefix={<BankOutlined style={{ color: 'var(--text-muted)' }} />}
              placeholder="Company Name"
            />
          </Form.Item>

          <Form.Item
            name="ownerName"
            rules={[{ required: true, message: 'Please input your name!' }]}
          >
            <Input
              className="premium-input"
              prefix={<UserOutlined style={{ color: 'var(--text-muted)' }} />}
              placeholder="Your Name"
            />
          </Form.Item>

          <Form.Item
            name="email"
            rules={[
              { required: true, message: 'Please input your email!' },
              { type: 'email', message: 'Please enter a valid email!' },
            ]}
          >
            <Input
              className="premium-input"
              prefix={<UserOutlined style={{ color: 'var(--text-muted)' }} />}
              placeholder="Admin Email address"
            />
          </Form.Item>

          <Form.Item
            name="password"
            rules={[
              { required: true, message: 'Please input your password!' },
              { min: 6, message: 'Password must be at least 6 characters!' }
            ]}
          >
            <Input.Password
              className="premium-input"
              prefix={<LockOutlined style={{ color: 'var(--text-muted)' }} />}
              placeholder="Password"
            />
          </Form.Item>

          <Form.Item>
            <Button
              type="primary"
              htmlType="submit"
              className="premium-btn premium-btn-primary"
              block
              loading={loading}
            >
              Create Workspace
            </Button>
          </Form.Item>
        </Form>

        <div className="auth-footer">
          Already have an account? <Link to="/login">Sign In</Link>
        </div>
      </div>
    </div>
  );
}
