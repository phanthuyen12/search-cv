FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py .
ENV DDGS_HOST=0.0.0.0 DDGS_PORT=8899 PYTHONUNBUFFERED=1
USER nobody
EXPOSE 8899
CMD ["python", "app.py"]
